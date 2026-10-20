use std::path::PathBuf;

fn main() {
    let out = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../src/bindings.ts");

    azulene_vanadium_lib::make_builder()
        .export(specta_typescript::Typescript::default(), out)
        .expect("Failed to export typescript bindings");

    println!("bindings.ts updated");
}