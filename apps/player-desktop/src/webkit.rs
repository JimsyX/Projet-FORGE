//! WebKitGTK d'avant la version 2.52, la page web d'Ubuntu 22.04 : la garder d'aplomb (ADR-176).
//!
//! En clair : WebKit traduit le moteur de jeu en code rapide pendant que le jeu tourne déjà. La version
//! 2.50.4 se trompe parfois à ce moment-là : le moteur s'arrête net, ou calcule faux. Rejoué des
//! milliers de fois : jamais quand la traduction se fait sans rien d'autre en même temps, et jamais avec
//! la version 2.52.6. Partagé par Forge, la ludothèque et le lecteur des jeux publiés.

/// Le réglage de WebKit, transmis à la page par l'environnement du programme.
const TOGETHER: &str = "JSC_useConcurrentJIT";
/// La première série de versions où la panne ne vient plus.
const SOUND: (u32, u32) = (2, 52);

/// À appeler avant d'ouvrir la fenêtre. Une version illisible, ou un réglage déjà choisi, ne change rien.
pub fn steady(version: Option<String>) {
    if version.as_deref().is_some_and(shaky) && std::env::var_os(TOGETHER).is_none() {
        std::env::set_var(TOGETHER, "false");
    }
}

fn shaky(version: &str) -> bool {
    let mut numbers = version.split('.').map(str::parse::<u32>);
    matches!(
        (numbers.next(), numbers.next()),
        (Some(Ok(major)), Some(Ok(minor))) if (major, minor) < SOUND
    )
}

#[cfg(test)]
mod tests {
    use super::shaky;

    #[test]
    fn seules_les_versions_avant_2_52_sont_reglees() {
        assert!(shaky("2.50.4"));
        assert!(shaky("2.36.0"));
        assert!(!shaky("2.52.0"));
        assert!(!shaky("2.52.6"));
        assert!(!shaky("3.0.1"));
        assert!(!shaky(""));
        assert!(!shaky("inconnue"));
    }
}
