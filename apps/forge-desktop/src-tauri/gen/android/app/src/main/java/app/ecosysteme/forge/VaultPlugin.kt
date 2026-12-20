package app.ecosysteme.forge

import android.app.Activity
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Coffre-fort de Forge sur Android (14h).
 *
 * - La clé de chiffrement (AES-256-GCM) naît dans le Keystore Android et n'en sort jamais.
 * - Chaque secret est chiffré dans un fichier du dossier « sans sauvegarde » de l'application
 *   (`noBackupFilesDir`) : ni la sauvegarde Google ni un transfert d'appareil ne l'emportent,
 *   et sans le Keystore de ce téléphone, le fichier est illisible.
 * - La référence du secret est liée au chiffrement : un fichier copié sous une autre référence est refusé.
 * - Rien n'est journalisé : ni la valeur, ni la référence.
 *
 * Ce greffon n'est appelé que par le backend Rust (`secrets::AndroidVault`). La page web ne peut pas
 * l'appeler : aucune capacité ne lui en donne le droit (`capabilities/main.json`).
 */
@InvokeArg
class VaultRef {
  lateinit var reference: String
}

@InvokeArg
class VaultEntry {
  lateinit var reference: String
  lateinit var value: String
}

private const val KEY_ALIAS = "eco.forge.coffre"
private const val FORMAT: Byte = 1
private const val IV_BYTES = 12
private const val TAG_BITS = 128
private const val MAX_VALUE_BYTES = 256 * 1024

@TauriPlugin
class VaultPlugin(private val activity: Activity) : Plugin(activity) {
  private val folder: File by lazy { File(activity.noBackupFilesDir, "coffre").apply { mkdirs() } }

  @Command
  fun set(invoke: Invoke) {
    val args = invoke.parseArgs(VaultEntry::class.java)
    val plain = args.value.toByteArray(Charsets.UTF_8)
    if (plain.size > MAX_VALUE_BYTES) {
      invoke.reject("secret trop grand : rien n'a été enregistré")
      return
    }
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, key())
    cipher.updateAAD(args.reference.toByteArray(Charsets.UTF_8))
    val sealed = cipher.doFinal(plain)
    plain.fill(0)
    val iv = cipher.iv
    check(iv.size == IV_BYTES)

    val file = AtomicFile(fileFor(args.reference))
    val out = file.startWrite()
    try {
      out.write(byteArrayOf(FORMAT))
      out.write(iv)
      out.write(sealed)
      file.finishWrite(out)
    } catch (e: Exception) {
      file.failWrite(out)
      invoke.reject("coffre-fort : écriture impossible, rien n'a été enregistré")
      return
    }
    invoke.resolve()
  }

  @Command
  fun read(invoke: Invoke) {
    val reference = invoke.parseArgs(VaultRef::class.java).reference
    val target = fileFor(reference)
    if (!target.exists()) {
      invoke.resolve(JSObject()) // pas de « value » : aucun secret sous cette référence
      return
    }
    val bytes = AtomicFile(target).readFully()
    if (bytes.size < 1 + IV_BYTES + TAG_BITS / 8 || bytes[0] != FORMAT) {
      invoke.reject("coffre-fort : fichier abîmé")
      return
    }
    val plain = try {
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(TAG_BITS, bytes, 1, IV_BYTES))
      cipher.updateAAD(reference.toByteArray(Charsets.UTF_8))
      cipher.doFinal(bytes, 1 + IV_BYTES, bytes.size - 1 - IV_BYTES)
    } catch (e: Exception) {
      // Pas de détail : le message d'erreur ne doit rien dire du contenu.
      invoke.reject("coffre-fort : secret illisible sur cet appareil")
      return
    }
    val result = JSObject()
    result.put("value", String(plain, Charsets.UTF_8))
    plain.fill(0)
    invoke.resolve(result)
  }

  @Command
  fun exists(invoke: Invoke) {
    val reference = invoke.parseArgs(VaultRef::class.java).reference
    val result = JSObject()
    result.put("exists", fileFor(reference).exists())
    invoke.resolve(result)
  }

  @Command
  fun delete(invoke: Invoke) {
    val reference = invoke.parseArgs(VaultRef::class.java).reference
    AtomicFile(fileFor(reference)).delete()
    invoke.resolve()
  }

  /** Le nom du fichier ne révèle pas la référence (empreinte SHA-256). */
  private fun fileFor(reference: String): File {
    val digest = MessageDigest.getInstance("SHA-256").digest(reference.toByteArray(Charsets.UTF_8))
    return File(folder, digest.joinToString("") { "%02x".format(it) } + ".secret")
  }

  /** La clé du Keystore, créée la première fois. Elle ne peut que chiffrer et déchiffrer, en GCM. */
  private fun key(): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    generator.init(
      KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .setRandomizedEncryptionRequired(true)
        .build()
    )
    return generator.generateKey()
  }
}
