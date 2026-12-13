import { useCallback, useEffect, useState } from "react";
import { everythingApi } from "@/api/everything.ts";
import type { EverythingStatus } from "@/bindings.ts";
import { log } from "@/log/log.ts";

/**
 * Probes whether the Everything client is available for searches.
 *
 * The probe is cached in Rust for two seconds, so mounting the settings page is
 * the only cost; there is no polling. `refresh` bypasses the cache when the
 * user asks for a fresh check. Pass `enabled: false` on platforms without
 * Everything to skip the probe entirely.
 */
export function useEverythingStatus(enabled = true): {
    status: EverythingStatus | null;
    loading: boolean;
    refresh: (force?: boolean) => Promise<void>;
} {
    const [status, setStatus] = useState<EverythingStatus | null>(null);
    const [loading, setLoading] = useState(false);

    const refresh = useCallback(async (force = false): Promise<void> => {
        setLoading(true);
        try {
            setStatus(await everythingApi.status(force));
        } catch (error) {
            log.error("Failed to probe the Everything status:", error);
            setStatus(null);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (!enabled) return;

        void refresh();
    }, [enabled, refresh]);

    return { status, loading, refresh };
}
