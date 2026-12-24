fn main() {
    // Les commandes de l'application ne sont permises que si une capacité les liste
    // (capabilities/main.json) : rien n'est ouvert par défaut.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "storage_get",
            "storage_set",
            "storage_delete",
            "storage_keys",
            "control_authorize",
            "control_grant",
            "control_policy",
            "control_set_rule",
            "control_audit",
            "secret_set",
            "secret_exists",
            "secret_delete",
            "export_file",
            "export_binary_file",
            "publish_key_status",
            "publish_key_create",
            "publish_key_backup",
            "publish_key_restore",
            "publish_apk",
            "publish_google_key_create",
            "publish_google",
            "ai_local",
            "ai_cloud_list",
            "ai_cloud_save",
            "ai_cloud_remove",
            "ai_cloud_chat",
            "forge_source_open",
            "forge_source_get",
            "forge_source_close",
            "github_push",
            "github_status",
            "github_token_status",
            "web_game_open",
            "app_ready",
        ]),
    ))
    .expect("échec de la préparation Tauri");
}
