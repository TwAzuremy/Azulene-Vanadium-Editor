//! Live screen colour sampling for the colour picker.
//!
//! A pick is a *session*, not a single call: [`start_color_pick`] opens one,
//! [`stop_color_pick`] closes it, and the colour travels to the frontend as
//! events while the session runs.
//!
//! - [`COLOR_PICK_PREVIEW_EVENT`] fires continuously with the colour under the
//!   cursor, so the picker can show what a click would commit.
//! - [`COLOR_PICK_PICKED_EVENT`] fires once, when the user confirms with the left
//!   mouse button.
//! - [`COLOR_PICK_CANCELLED_EVENT`] fires once, when the user backs out with the
//!   right button or Escape, or when the platform cannot sample at all.
//!
//! The mechanism is platform specific and lives in [`platform`]:
//!
//! - **Windows** installs a `WH_MOUSE_LL` global mouse hook and reads the pixel
//!   under the pointer with GDI (`GetPixel`) on every move. The hook runs on a
//!   dedicated thread with its own message pump; the left button is swallowed by
//!   the hook so confirming a pick cannot also click whatever is underneath.
//!   Escape is polled from a timer on that thread, because a low-level mouse hook
//!   never sees the keyboard.
//! - **macOS** shows the system `NSColorSampler` magnifier, which AppKit only
//!   presents from the main thread. It supplies its own live preview, so this
//!   platform emits only the final picked/cancelled verdict.
//! - **Linux** polls the pointer over X11 (`XQueryPointer` plus `GetImage` on the
//!   root window), which gives a live preview without a hook. X11 has no global
//!   mouse hook, so the confirming click cannot be swallowed and Escape is not
//!   observed: the button state from the same poll confirms or cancels instead.
//!
//! Events are emitted from a second thread, so a slow webview never delays the
//! mouse hook: the hook only pushes into a channel.

use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_log::log;

use crate::error::AppError;

/// Emitted while the cursor moves: the colour under it right now.
pub const COLOR_PICK_PREVIEW_EVENT: &str = "color-picker:preview";

/// Emitted once, when the user confirms the colour under the cursor.
pub const COLOR_PICK_PICKED_EVENT: &str = "color-picker:picked";

/// Emitted once, when the user backs out of a pick or the platform cannot sample.
pub const COLOR_PICK_CANCELLED_EVENT: &str = "color-picker:cancelled";

/// Payload of the preview and picked events: one `#rrggbb` colour.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ColorPick {
    /// The sampled colour, always `#rrggbb`.
    pub color: String,
}

/// The pick that is currently running, if any.
///
/// The state owns the session so it can be torn down from anywhere: an explicit
/// stop, a new pick replacing a finished one, or the application shutting down.
#[derive(Default)]
pub struct ColorPickerState {
    /// At most one session runs at a time; a second start is a no-op.
    session: Mutex<Option<platform::Session>>,
}

impl Drop for ColorPickerState {
    fn drop(&mut self) {
        // A global mouse hook must not outlive the application: unhook it and
        // let the thread drain before the process exits.
        if let Ok(mut slot) = self.session.lock()
            && let Some(session) = slot.take()
        {
            session.stop();
        }
    }
}

/// Starts a pick session.
///
/// Emits [`COLOR_PICK_PREVIEW_EVENT`] while the cursor moves and exactly one
/// verdict event at the end. Calling this while a session is already running is
/// a no-op, which keeps a doubled effect from tearing down the first session.
///
/// # Errors
///
/// Fails with [`AppError::Internal`] when the platform cannot install its
/// sampler — no desktop session, no display connection, or a hook the system
/// refuses.
#[tauri::command]
#[specta::specta]
pub async fn start_color_pick(app: AppHandle) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || open_session(&app))
        .await
        .map_err(|error| AppError::Internal(format!("colour picker task failed: {error}")))?
}

/// Stops the running pick session, if any.
///
/// The frontend calls this on unmount and after a verdict; the session also ends
/// by itself when the user picks or cancels. A session that had not reached a
/// verdict yet ends as a cancel and emits [`COLOR_PICK_CANCELLED_EVENT`], so a
/// listener that is still waiting is never left hanging.
///
/// # Errors
///
/// Fails with [`AppError::Internal`] only when the state lock is poisoned.
#[tauri::command]
#[specta::specta]
pub async fn stop_color_pick(app: AppHandle) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || close_session(&app))
        .await
        .map_err(|error| AppError::Internal(format!("colour picker task failed: {error}")))?
}

/// Opens a session, replacing one that already finished.
fn open_session(app: &AppHandle) -> Result<(), AppError> {
    let state = app.state::<ColorPickerState>();
    let mut slot = state
        .session
        .lock()
        .map_err(|_| AppError::Internal("the colour picker state is poisoned".to_string()))?;

    if let Some(session) = slot.take() {
        if session.is_finished() {
            // The verdict event already went out; only the thread needs joining.
            session.stop();
            *slot = Some(platform::start(app)?);
        } else {
            // A pick is already live: keep it rather than restarting the hook.
            *slot = Some(session);
        }

        return Ok(());
    }

    *slot = Some(platform::start(app)?);

    Ok(())
}

/// Stops the session, waiting for the platform thread to tear down.
fn close_session(app: &AppHandle) -> Result<(), AppError> {
    let state = app.state::<ColorPickerState>();
    let mut slot = state
        .session
        .lock()
        .map_err(|_| AppError::Internal("the colour picker state is poisoned".to_string()))?;

    let Some(session) = slot.take() else {
        return Ok(());
    };

    // A session that had not reached a verdict yet is being cancelled by the
    // caller, so the frontend gets the same event a user cancel would send and
    // a listener that is still waiting is never left hanging.
    let live = !session.is_finished();
    session.stop();

    if live {
        emit(app, COLOR_PICK_CANCELLED_EVENT, ());
    }

    Ok(())
}

/// Sends one event to the frontend, logging instead of failing the session.
fn emit(app: &AppHandle, event: &str, payload: impl Serialize + Clone) {
    if let Err(error) = app.emit(event, payload) {
        log::warn!("Failed to emit the colour-picker event {event}: {error}");
    }
}

// X11 pixel maths, shared by the Linux sampler and its tests.
#[cfg(any(target_os = "linux", test))]
mod pixels {
    use super::AppError;

    /// Assembles the server's pixel value from a `GetImage` reply.
    ///
    /// The reply carries no pixel size — `Visualtype` has no bit depth — and the
    /// server pads the row to a 4-byte boundary, so the value is built from the
    /// bytes that are present, in the byte order the connection negotiated. The
    /// channel masks then drop whatever padding bits remain.
    pub fn raw_pixel(data: &[u8], big_endian: bool) -> Result<u32, AppError> {
        if data.is_empty() {
            return Err(AppError::Internal(
                "the X11 server returned an empty pixel".to_string(),
            ));
        }

        let bytes = &data[..data.len().min(4)];

        Ok(bytes.iter().enumerate().fold(0u32, |pixel, (index, byte)| {
            let shift = if big_endian {
                (bytes.len() - 1 - index) * 8
            } else {
                index * 8
            };

            pixel | (u32::from(*byte) << shift)
        }))
    }

    /// Extracts one masked channel, scaled from the mask's width to 0-255.
    ///
    /// The masks are not always byte-sized (30-bit visuals, unusual channels),
    /// so the value is normalised against the mask instead of shifted blindly.
    pub fn channel(pixel: u32, mask: u32) -> u8 {
        if mask == 0 {
            return 0;
        }

        let shift = mask.trailing_zeros();
        let maximum = mask >> shift;
        let value = (pixel & mask) >> shift;
        let scaled = (u64::from(value) * 255 + u64::from(maximum) / 2) / u64::from(maximum);

        scaled as u8
    }

    #[cfg(test)]
    mod tests {
        use super::{channel, raw_pixel};

        #[test]
        fn assembles_little_endian_pixels() {
            // A 24-bit reply padded to four bytes: 0x00336699 in BGR order.
            assert_eq!(
                raw_pixel(&[0x99, 0x66, 0x33, 0x00], false).unwrap(),
                0x0033_6699
            );
        }

        #[test]
        fn assembles_big_endian_pixels() {
            assert_eq!(
                raw_pixel(&[0x00, 0x33, 0x66, 0x99], true).unwrap(),
                0x0033_6699
            );
        }

        #[test]
        fn rejects_an_empty_pixel() {
            assert!(raw_pixel(&[], false).is_err());
        }

        #[test]
        fn scales_masks_of_any_width() {
            // 8-bit channels.
            assert_eq!(channel(0x0000ff, 0x0000ff), 0xff);
            assert_eq!(channel(0x00ff00, 0x00ff00), 0xff);
            // 10-bit channels normalise to the same byte.
            assert_eq!(channel(0x0003ff, 0x0003ff), 0xff);
            assert_eq!(channel(0x000200, 0x0003ff), 128);
            // A zero mask has no channel to report.
            assert_eq!(channel(0xffff, 0), 0);
        }
    }
}

// Windows: a low-level mouse hook feeds the pixel under the cursor.
#[cfg(windows)]
mod platform {
    use std::sync::mpsc::{self, Receiver, Sender};
    use std::sync::{Arc, Mutex};
    use std::thread::{self, JoinHandle};
    use std::time::{Duration, Instant};

    use tauri::AppHandle;
    use tauri_plugin_log::log;
    use windows::Win32::Foundation::{LPARAM, LRESULT, POINT, WPARAM};
    use windows::Win32::Graphics::Gdi::{CLR_INVALID, GetDC, GetPixel, HDC, ReleaseDC};
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_ESCAPE};
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, GetMessageW, KillTimer, MSG, MSLLHOOKSTRUCT, PostThreadMessageW, SetTimer,
        SetWindowsHookExW, UnhookWindowsHookEx, WH_MOUSE_LL, WM_LBUTTONDOWN, WM_MOUSEMOVE, WM_QUIT,
        WM_RBUTTONDOWN, WM_TIMER,
    };

    use super::{
        AppError, COLOR_PICK_CANCELLED_EVENT, COLOR_PICK_PICKED_EVENT, COLOR_PICK_PREVIEW_EVENT,
        ColorPick, emit,
    };

    /// One preview per display frame at most: the hook sees far more moves than
    /// the UI can draw, and every preview crosses the IPC bridge.
    const PREVIEW_INTERVAL: Duration = Duration::from_millis(16);

    /// How often the pick thread checks Escape, since the hook only sees mice.
    const ESCAPE_TICK_MS: u32 = 33;

    /// What the hook reports to the emitting thread.
    enum Outcome {
        Preview(String),
        Picked(String),
        Cancelled,
    }

    /// A running pick: the thread that owns the hook, addressed by its id.
    pub struct Session {
        thread: JoinHandle<()>,
        thread_id: u32,
    }

    impl Session {
        /// Whether the hook thread already ended.
        pub fn is_finished(&self) -> bool {
            self.thread.is_finished()
        }

        /// Asks the hook thread to quit and waits for its teardown.
        pub fn stop(self) {
            // The message wakes `GetMessageW`, which is what lets the loop end.
            if let Err(error) =
                unsafe { PostThreadMessageW(self.thread_id, WM_QUIT, WPARAM(0), LPARAM(0)) }
            {
                log::warn!("Failed to stop the colour-picker thread: {error}");
            }

            let _ = self.thread.join();
        }
    }

    /// The state the hook needs: the desktop DC and the channel to the emitter.
    ///
    /// The DC is stored as a plain integer because a raw pointer would make the
    /// static unsound to share; it is only ever used on the hook thread.
    struct HookSession {
        dc: isize,
        outcomes: Sender<Outcome>,
    }

    /// The session the hook reads from, cleared during teardown.
    static ACTIVE: Mutex<Option<Arc<HookSession>>> = Mutex::new(None);

    /// Throttles previews: same colour as last time, or too soon after it.
    #[derive(Default)]
    struct SampleGate {
        last_color: Option<String>,
        last_emit: Option<Instant>,
    }

    impl SampleGate {
        /// Whether this colour is different enough to report.
        fn accept(&mut self, color: &str, now: Instant) -> bool {
            let same_color = self.last_color.as_deref() == Some(color);
            let soon = self
                .last_emit
                .is_some_and(|last| now.duration_since(last) < PREVIEW_INTERVAL);

            if same_color && soon {
                return false;
            }

            self.last_color = Some(color.to_string());
            self.last_emit = Some(now);

            true
        }
    }

    /// The gate is only touched from the hook thread, which runs one message at
    /// a time; the mutex exists to make it `Sync`.
    static GATE: Mutex<SampleGate> = Mutex::new(SampleGate {
        last_color: None,
        last_emit: None,
    });

    /// Opens a session: spawns the emitter, then the hook, and waits until the
    /// hook is installed so the first move is not missed.
    pub fn start(app: &AppHandle) -> Result<Session, AppError> {
        let (outcomes, receiver) = mpsc::channel::<Outcome>();
        let (ready, readiness) = mpsc::channel::<Result<u32, String>>();

        let emitter_app = app.clone();
        let emitter = thread::Builder::new()
            .name("color-pick-emit".to_string())
            .spawn(move || emit_loop(&emitter_app, receiver))
            .map_err(|error| {
                AppError::Internal(format!(
                    "could not start the colour-picker emitter: {error}"
                ))
            })?;

        let hook_outcomes = outcomes.clone();
        let thread = thread::Builder::new()
            .name("color-pick-hook".to_string())
            .spawn(move || run(hook_outcomes, ready, emitter))
            .map_err(|error| {
                AppError::Internal(format!("could not start the mouse hook: {error}"))
            })?;

        // A blocking wait is enough: the hook thread reports its outcome before
        // it can go silent, and a panic drops the sender, which ends the wait.
        match readiness.recv() {
            Ok(Ok(thread_id)) => Ok(Session { thread, thread_id }),
            Ok(Err(message)) => {
                let _ = thread.join();
                Err(AppError::Internal(message))
            }
            Err(error) => {
                let _ = thread.join();
                Err(AppError::Internal(format!(
                    "the mouse hook thread stopped before it was ready: {error}"
                )))
            }
        }
    }

    /// Runs the hook thread: install, pump messages, then tear everything down.
    fn run(outcomes: Sender<Outcome>, ready: Sender<Result<u32, String>>, emitter: JoinHandle<()>) {
        let hook = match unsafe { SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_hook), None, 0) } {
            Ok(hook) => hook,
            Err(error) => {
                let _ = ready.send(Err(format!("could not install the mouse hook: {error}")));

                return;
            }
        };

        // One DC for the whole session: `GetPixel` only reads, so it can be
        // reused for every sample until teardown.
        let dc = unsafe { GetDC(None) };
        if dc.is_invalid() {
            let _ = unsafe { UnhookWindowsHookEx(hook) };
            let _ = ready.send(Err("could not open the screen device context".to_string()));

            return;
        }

        if let Ok(mut slot) = ACTIVE.lock() {
            *slot = Some(Arc::new(HookSession {
                dc: dc.0 as isize,
                outcomes: outcomes.clone(),
            }));
        }

        let timer = unsafe { SetTimer(None, 0, ESCAPE_TICK_MS, None) };
        let thread_id = unsafe { GetCurrentThreadId() };
        let _ = ready.send(Ok(thread_id));

        let mut message = MSG::default();
        loop {
            let result = unsafe { GetMessageW(&mut message, None, 0, 0) };
            if result.0 <= 0 {
                break;
            }

            if message.message == WM_TIMER && escape_pressed() {
                if let Ok(slot) = ACTIVE.lock()
                    && let Some(session) = slot.as_ref()
                {
                    let _ = session.outcomes.send(Outcome::Cancelled);
                }

                break;
            }
        }

        let _ = unsafe { UnhookWindowsHookEx(hook) };
        if timer != 0 {
            let _ = unsafe { KillTimer(None, timer) };
        }
        unsafe { ReleaseDC(None, dc) };

        // Dropping the last sender closes the channel, which ends the emitter.
        // `outcomes` must go too: it is a sender of its own, so leaving it alive
        // would keep the emitter blocked in `recv` and `join` would never return.
        if let Ok(mut slot) = ACTIVE.lock() {
            *slot = None;
        }
        drop(outcomes);

        let _ = emitter.join();
    }

    /// Forwards the session's outcomes to the frontend until the verdict.
    fn emit_loop(app: &AppHandle, receiver: Receiver<Outcome>) {
        while let Ok(outcome) = receiver.recv() {
            match outcome {
                Outcome::Preview(color) => {
                    emit(app, COLOR_PICK_PREVIEW_EVENT, ColorPick { color });
                }
                Outcome::Picked(color) => {
                    emit(app, COLOR_PICK_PICKED_EVENT, ColorPick { color });

                    return;
                }
                Outcome::Cancelled => {
                    emit(app, COLOR_PICK_CANCELLED_EVENT, ());

                    return;
                }
            }
        }
    }

    /// Handles one low-level mouse event.
    ///
    /// # Safety
    ///
    /// Called by Windows with a valid `lparam` pointing at an `MSLLHOOKSTRUCT`
    /// whenever `code` is non-negative.
    unsafe extern "system" fn mouse_hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code < 0 {
            return unsafe { CallNextHookEx(None, code, wparam, lparam) };
        }

        let session = ACTIVE
            .lock()
            .ok()
            .and_then(|slot| slot.as_ref().map(Arc::clone));

        let Some(session) = session else {
            return unsafe { CallNextHookEx(None, code, wparam, lparam) };
        };

        // SAFETY: Windows documents `lparam` as an `MSLLHOOKSTRUCT` for every
        // mouse event that reaches here.
        let info = unsafe { &*(lparam.0 as *const MSLLHOOKSTRUCT) };
        let point: POINT = info.pt;

        match wparam.0 as u32 {
            WM_MOUSEMOVE => {
                if let Some(color) = read_color(session.dc, point.x, point.y) {
                    let accepted = GATE
                        .lock()
                        .map(|mut gate| gate.accept(&color, Instant::now()))
                        .unwrap_or(true);

                    if accepted {
                        let _ = session.outcomes.send(Outcome::Preview(color));
                    }
                }
            }
            WM_LBUTTONDOWN => {
                let verdict = match read_color(session.dc, point.x, point.y) {
                    Some(color) => Outcome::Picked(color),
                    None => Outcome::Cancelled,
                };
                let _ = session.outcomes.send(verdict);
                request_exit();

                // Swallow the click: it belongs to the pick, not to whatever
                // window happens to sit under the cursor.
                return LRESULT(1);
            }
            WM_RBUTTONDOWN => {
                let _ = session.outcomes.send(Outcome::Cancelled);
                request_exit();

                return LRESULT(1);
            }
            _ => {}
        }

        unsafe { CallNextHookEx(None, code, wparam, lparam) }
    }

    /// Reads the pixel under `(x, y)` from the session's desktop DC.
    fn read_color(dc: isize, x: i32, y: i32) -> Option<String> {
        // SAFETY: `dc` came from `GetDC` on the hook thread and outlives the call.
        let pixel = unsafe { GetPixel(HDC(dc as *mut _), x, y) };
        if pixel.0 == CLR_INVALID {
            None
        } else {
            Some(to_hex(pixel.0))
        }
    }

    /// Formats a `COLORREF` (`0x00BBGGRR`, as GDI returns it) as `#rrggbb`.
    fn to_hex(pixel: u32) -> String {
        format!(
            "#{:02x}{:02x}{:02x}",
            pixel & 0xff,
            (pixel >> 8) & 0xff,
            (pixel >> 16) & 0xff
        )
    }

    /// Whether Escape is held down right now.
    fn escape_pressed() -> bool {
        // The high bit means "down" since the last call, which is all a cancel
        // needs; low-level mouse hooks never receive the key itself.
        let state = unsafe { GetAsyncKeyState(VK_ESCAPE.0 as i32) };

        (state as u16 & 0x8000) != 0
    }

    /// Asks the current thread's message loop to return by queueing `WM_QUIT`.
    fn request_exit() {
        // SAFETY: the hook always runs on the thread that installed it.
        let thread_id = unsafe { GetCurrentThreadId() };
        let _ = unsafe { PostThreadMessageW(thread_id, WM_QUIT, WPARAM(0), LPARAM(0)) };
    }

    #[cfg(test)]
    mod tests {
        use super::{SampleGate, to_hex};
        use std::time::{Duration, Instant};

        #[test]
        fn formats_colorrefs_in_rgb_order() {
            // GDI stores blue first, so 0x0000ff is pure red.
            assert_eq!(to_hex(0x0000ff), "#ff0000");
            assert_eq!(to_hex(0x336699), "#996633");
        }

        #[test]
        fn gate_reports_a_colour_once() {
            let mut gate = SampleGate::default();
            let now = Instant::now();

            assert!(gate.accept("#102030", now));
            // Same colour inside the frame budget: the UI already shows it.
            assert!(!gate.accept("#102030", now + Duration::from_millis(1)));
            // Same colour later: a real move back onto it still counts.
            assert!(gate.accept("#102030", now + Duration::from_millis(40)));
        }

        #[test]
        fn gate_reports_a_colour_change_at_once() {
            let mut gate = SampleGate::default();
            let start = Instant::now();

            assert!(gate.accept("#000000", start));
            // A different colour is a real move, so it is never held back.
            assert!(gate.accept("#ffffff", start + Duration::from_millis(5)));
            // The same colour inside the frame budget is dropped: the UI has it.
            assert!(!gate.accept("#ffffff", start + Duration::from_millis(8)));
            // A later frame reports it again, so a jittery pointer still updates.
            assert!(gate.accept("#ffffff", start + Duration::from_millis(30)));
        }
    }
}

// macOS: the system magnifier, which owns its own preview.
#[cfg(target_os = "macos")]
mod platform {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::mpsc;
    use std::thread::{self, JoinHandle};
    use std::time::{Duration, Instant};

    use block2::RcBlock;
    use objc2_app_kit::{NSColor, NSColorSampler, NSColorSpace};
    use tauri::AppHandle;
    use tauri_plugin_log::log;

    use super::{AppError, COLOR_PICK_CANCELLED_EVENT, COLOR_PICK_PICKED_EVENT, ColorPick, emit};

    /// How long to wait for the magnifier to report a colour.
    ///
    /// The sampler stays open until the user acts, so this only bounds a session
    /// that never finishes.
    const SESSION_TIMEOUT: Duration = Duration::from_secs(300);

    /// How often the waiting thread looks at the cancel flag.
    ///
    /// AppKit reports only through the block, so a short wake-up is the only way
    /// a stop can end the thread before the user dismisses the magnifier.
    const WAKE_INTERVAL: Duration = Duration::from_millis(50);

    /// A running pick. AppKit keeps the magnifier up regardless, so stopping can
    /// only suppress the verdict.
    pub struct Session {
        thread: JoinHandle<()>,
        cancelled: Arc<AtomicBool>,
    }

    impl Session {
        /// Whether the sampler thread already ended.
        pub fn is_finished(&self) -> bool {
            self.thread.is_finished()
        }

        /// Marks the pick as abandoned so a late verdict is not delivered.
        pub fn stop(self) {
            self.cancelled.store(true, Ordering::SeqCst);
        }
    }

    /// Asks the main thread to present the magnifier, then waits for its verdict.
    ///
    /// Returns only once AppKit accepted (or refused) the presentation, so a
    /// platform that cannot show the magnifier fails the command instead of
    /// silently doing nothing.
    pub fn start(app: &AppHandle) -> Result<Session, AppError> {
        let app = app.clone();
        let cancelled = Arc::new(AtomicBool::new(false));
        let flag = Arc::clone(&cancelled);
        let (ready_sender, ready_receiver) = mpsc::channel::<Result<(), String>>();

        let thread = thread::Builder::new()
            .name("color-pick-sampler".to_string())
            .spawn(move || sample(&app, &flag, &ready_sender))
            .map_err(|error| {
                AppError::Internal(format!("could not start the colour sampler: {error}"))
            })?;

        match ready_receiver.recv() {
            Ok(Ok(())) => Ok(Session { thread, cancelled }),
            Ok(Err(error)) => {
                let _ = thread.join();

                Err(AppError::Internal(format!(
                    "could not present the system colour sampler: {error}"
                )))
            }
            Err(error) => {
                let _ = thread.join();

                Err(AppError::Internal(format!(
                    "the colour sampler stopped before it presented: {error}"
                )))
            }
        }
    }

    /// Presents the sampler on the main thread and emits the verdict it reports.
    fn sample(app: &AppHandle, cancelled: &AtomicBool, ready: &mpsc::Sender<Result<(), String>>) {
        let (sender, receiver) = mpsc::channel::<Option<String>>();

        // AppKit insists on the main thread: present the sampler there and keep
        // this thread waiting for the handler's verdict.
        let presented = app.clone().run_on_main_thread(move || {
            let sampler = NSColorSampler::new();

            let callback = sender.clone();
            let handler = RcBlock::new(move |color: *mut NSColor| {
                // SAFETY: AppKit passes either NULL (the user cancelled) or a
                // valid NSColor that outlives the call.
                let hex = unsafe { color.as_ref() }.and_then(color_to_hex);
                let _ = callback.send(hex);
            });

            // SAFETY: AppKit retains the sampler until the session ends and
            // copies the handler, so both outlive this call.
            unsafe { sampler.showSamplerWithSelectionHandler(&handler) };
        });

        if let Err(error) = presented {
            log::warn!("Failed to present the colour sampler: {error}");
            let _ = ready.send(Err(error.to_string()));

            return;
        }

        let _ = ready.send(Ok(()));

        // Wake up regularly so a stop can end this thread instead of leaving it
        // parked on the channel for the whole timeout.
        let deadline = Instant::now() + SESSION_TIMEOUT;
        let verdict = loop {
            if cancelled.load(Ordering::SeqCst) || Instant::now() >= deadline {
                break None;
            }

            match receiver.recv_timeout(WAKE_INTERVAL) {
                Ok(verdict) => break verdict,
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => break None,
            }
        };

        if cancelled.load(Ordering::SeqCst) {
            return;
        }

        match verdict {
            Some(color) => emit(app, COLOR_PICK_PICKED_EVENT, ColorPick { color }),
            None => emit(app, COLOR_PICK_CANCELLED_EVENT, ()),
        }
    }

    /// Converts an `NSColor` to `#rrggbb`, through the sRGB space.
    fn color_to_hex(color: &NSColor) -> Option<String> {
        // The sampled pixel may sit in a device or catalog space; sRGB is the
        // one the picker works in.
        let space = NSColorSpace::sRGBColorSpace();
        let srgb = color.colorUsingColorSpace(&space)?;

        Some(format!(
            "#{:02x}{:02x}{:02x}",
            to_byte(srgb.redComponent()),
            to_byte(srgb.greenComponent()),
            to_byte(srgb.blueComponent())
        ))
    }

    /// Rounds a normalised AppKit component to a byte, clamping out-of-gamut values.
    fn to_byte(component: f64) -> u8 {
        (component.clamp(0.0, 1.0) * 255.0).round() as u8
    }
}

// Linux: the pointer is polled and the pixel under it read over X11.
#[cfg(target_os = "linux")]
mod platform {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::thread::{self, JoinHandle};
    use std::time::Duration;

    use tauri::AppHandle;
    use tauri_plugin_log::log;
    use x11rb::connection::Connection;
    use x11rb::protocol::xproto::{
        ConnectionExt, ImageFormat, ImageOrder, KeyButMask, Visualtype, Window,
    };
    use x11rb::rust_connection::RustConnection;

    use super::pixels::{channel, raw_pixel};
    use super::{
        AppError, COLOR_PICK_CANCELLED_EVENT, COLOR_PICK_PICKED_EVENT, COLOR_PICK_PREVIEW_EVENT,
        ColorPick, emit,
    };

    /// How often the pointer is polled.
    ///
    /// X11 has no global mouse hook, so the position and the button state are
    /// asked for in a loop. Thirty ticks a second keeps the preview responsive
    /// without turning a pick into a stream of round trips.
    const POLL_INTERVAL: Duration = Duration::from_millis(33);

    /// Which of the two buttons a pick listens to are held down.
    #[derive(Clone, Copy, Default, PartialEq, Eq)]
    struct Buttons {
        /// The left button, which confirms the pick.
        left: bool,
        /// The right button, which cancels the pick.
        right: bool,
    }

    /// A running pick.
    pub struct Session {
        thread: JoinHandle<()>,
        cancelled: Arc<AtomicBool>,
    }

    impl Session {
        /// Whether the sampling loop already ended.
        pub fn is_finished(&self) -> bool {
            self.thread.is_finished()
        }

        /// Stops the loop and waits for it to end.
        pub fn stop(self) {
            self.cancelled.store(true, Ordering::SeqCst);
            let _ = self.thread.join();
        }
    }

    /// Connects to the display and starts the sampling loop.
    ///
    /// The connection is opened here rather than on the sampling thread so a
    /// missing or unusable display fails the command, which the picker shows as
    /// "unavailable", instead of looking like a cancelled pick.
    pub fn start(app: &AppHandle) -> Result<Session, AppError> {
        let (connection, screen_number) = x11rb::connect(None).map_err(|error| {
            AppError::Internal(format!("could not connect to the X11 display: {error}"))
        })?;

        let root = connection.setup().roots[screen_number].root;
        let geometry = connection
            .get_geometry(root)
            .map_err(x11_error)?
            .reply()
            .map_err(x11_error)?;
        let visual_id = connection
            .get_window_attributes(root)
            .map_err(x11_error)?
            .reply()
            .map_err(x11_error)?
            .visual;
        // The core protocol carries no "get visual info" request: the visual
        // table travels with the connection setup, so the root window's visual
        // is looked up there.
        let visual = *connection.setup().roots[screen_number]
            .allowed_depths
            .iter()
            .find(|depth| depth.depth == geometry.depth)
            .and_then(|depth| {
                depth
                    .visuals
                    .iter()
                    .find(|visual| visual.visual_id == visual_id)
            })
            .ok_or_else(|| {
                AppError::Internal("the X11 visual of the root window is unknown".to_string())
            })?;

        if std::env::var_os("WAYLAND_DISPLAY").is_some() {
            log::warn!(
                "Wayland session: sampling reads the XWayland root window, which does not show native Wayland windows, so colours may be blank."
            );
        }

        let big_endian = connection.setup().image_byte_order == ImageOrder::MSB_FIRST;

        let app = app.clone();
        let cancelled = Arc::new(AtomicBool::new(false));
        let flag = Arc::clone(&cancelled);

        let thread = thread::Builder::new()
            .name("color-pick-sampler".to_string())
            .spawn(move || run(&app, &flag, &connection, root, visual, big_endian))
            .map_err(|error| {
                AppError::Internal(format!("could not start the colour sampler: {error}"))
            })?;

        Ok(Session { thread, cancelled })
    }

    /// Runs the sampling loop and reports a failure that ended it.
    fn run(
        app: &AppHandle,
        cancelled: &AtomicBool,
        connection: &RustConnection,
        root: Window,
        visual: Visualtype,
        big_endian: bool,
    ) {
        if let Err(error) = poll(app, cancelled, connection, root, visual, big_endian) {
            log::warn!("X11 screen sampling failed: {error}");
            emit(app, COLOR_PICK_CANCELLED_EVENT, ());
        }
    }

    /// Polls the pointer until the user confirms, cancels, or the session stops.
    fn poll(
        app: &AppHandle,
        cancelled: &AtomicBool,
        connection: &RustConnection,
        root: Window,
        visual: Visualtype,
        big_endian: bool,
    ) -> Result<(), AppError> {
        // A button that is already held when the pick opens belongs to whatever
        // the user was doing before, so only a fresh press counts as an answer.
        let mut held = buttons(
            connection
                .query_pointer(root)
                .map_err(x11_error)?
                .reply()
                .map_err(x11_error)?
                .mask,
        );
        let mut shown: Option<String> = None;
        let mut sampled: Option<(i16, i16)> = None;

        loop {
            thread::sleep(POLL_INTERVAL);

            if cancelled.load(Ordering::SeqCst) {
                return Ok(());
            }

            let pointer = connection
                .query_pointer(root)
                .map_err(x11_error)?
                .reply()
                .map_err(x11_error)?;
            let pressed = buttons(pointer.mask);

            if pressed.left && !held.left {
                let color = read_color(
                    connection,
                    root,
                    pointer.root_x,
                    pointer.root_y,
                    visual,
                    big_endian,
                )?;
                emit(app, COLOR_PICK_PICKED_EVENT, ColorPick { color });

                return Ok(());
            }

            if pressed.right && !held.right {
                emit(app, COLOR_PICK_CANCELLED_EVENT, ());

                return Ok(());
            }

            held = pressed;

            // A pixel only changes when the pointer moves, so a still cursor
            // costs one round trip per tick instead of two.
            let position = (pointer.root_x, pointer.root_y);
            if sampled != Some(position) {
                let color =
                    read_color(connection, root, position.0, position.1, visual, big_endian)?;
                sampled = Some(position);

                if shown.as_deref() != Some(color.as_str()) {
                    shown = Some(color.clone());
                    emit(app, COLOR_PICK_PREVIEW_EVENT, ColorPick { color });
                }
            }
        }
    }

    /// Reads which of the pick's two buttons a `QueryPointer` mask holds down.
    fn buttons(mask: KeyButMask) -> Buttons {
        let bits = u16::from(mask);

        Buttons {
            left: bits & (1 << 8) != 0,
            right: bits & (1 << 10) != 0,
        }
    }

    /// Reads the pixel under `(x, y)` from the root window.
    fn read_color(
        connection: &RustConnection,
        root: Window,
        x: i16,
        y: i16,
        visual: Visualtype,
        big_endian: bool,
    ) -> Result<String, AppError> {
        let image = connection
            .get_image(ImageFormat::Z_PIXMAP, root, x, y, 1, 1, !0)
            .map_err(x11_error)?
            .reply()
            .map_err(x11_error)?;
        let pixel = raw_pixel(&image.data, big_endian)?;

        Ok(format!(
            "#{:02x}{:02x}{:02x}",
            channel(pixel, visual.red_mask),
            channel(pixel, visual.green_mask),
            channel(pixel, visual.blue_mask)
        ))
    }

    /// Wraps the two X11 error types into one application error.
    fn x11_error(error: impl std::fmt::Display) -> AppError {
        AppError::Internal(format!("X11 request failed: {error}"))
    }
}

// Anything else (Android, iOS): there is no desktop to sample from yet.
#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
mod platform {
    use tauri::AppHandle;

    use super::AppError;

    /// Rejects every pick: no desktop sampler exists for this target.
    pub struct Session;

    impl Session {
        /// Never runs, so it is always finished.
        pub fn is_finished(&self) -> bool {
            true
        }

        /// Nothing to tear down.
        pub fn stop(self) {}
    }

    /// Rejects every pick with the platform limitation.
    pub fn start(_app: &AppHandle) -> Result<Session, AppError> {
        Err(AppError::Internal(
            "screen sampling is not implemented on this platform".to_string(),
        ))
    }
}
