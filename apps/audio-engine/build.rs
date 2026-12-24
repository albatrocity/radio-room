fn main() {
    println!("cargo:rerun-if-changed=native/hal.m");
    println!("cargo:rerun-if-changed=native/hal.h");
    cc::Build::new()
        .file("native/hal.m")
        .flag("-fobjc-arc")
        .flag("-mmacosx-version-min=14.2")
        .include("native")
        .compile("lr_hal");
    println!("cargo:rustc-link-lib=framework=CoreAudio");
    println!("cargo:rustc-link-lib=framework=AudioToolbox");
    println!("cargo:rustc-link-lib=framework=Foundation");
    println!("cargo:rustc-link-lib=framework=CoreFoundation");
    println!("cargo:rustc-link-lib=framework=AVFoundation");
}
