//! Fabrique le complément Google Play du lecteur (14l-3), à partir de l'APK et de l'AAB que Gradle vient
//! de construire. Lancé par la CI (.github/workflows/android.yml), jamais par Forge :
//!
//! `cargo run -p forge-apk --example complement -- lecteur.apk lecteur.aab lecteur-google.bin`

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [apk, aab, out] = args.as_slice() else {
        eprintln!("usage : complement <lecteur.apk> <lecteur.aab> <lecteur-google.bin>");
        std::process::exit(2);
    };
    let read = |path: &String| std::fs::read(path).unwrap_or_else(|e| panic!("{path} : {e}"));
    let part = forge_apk::google::complement(&read(apk), &read(aab)).expect("complément");
    std::fs::write(out, &part).expect("écrire le complément");
    println!("Complément Google Play : {} octets", part.len());
}
