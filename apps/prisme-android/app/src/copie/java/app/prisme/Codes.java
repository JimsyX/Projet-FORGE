package app.prisme;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Locale;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Les calculs de sécurité, sans rien d'Android : essayés sur ordinateur avec les exemples officiels (RFC 6238, RFC 4648).
 * Aucun algorithme maison : seulement ceux du système.
 */
final class Codes {
    private static final String ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    static final int STEP = 30;
    private static final byte[] MAGIC = {'P', 'R', 'I', 'S', 'M', 'E', '0', '1'};
    private static final int ROUNDS = 600_000;
    static final SecureRandom RANDOM = new SecureRandom();

    private Codes() {}

    static byte[] random(int size) {
        byte[] b = new byte[size];
        RANDOM.nextBytes(b);
        return b;
    }

    static String base32(byte[] data) {
        StringBuilder s = new StringBuilder();
        int bits = 0, left = 0;
        for (byte b : data) {
            bits = (bits << 8) | (b & 255);
            left += 8;
            while (left >= 5) {
                left -= 5;
                s.append(ALPHABET.charAt((bits >> left) & 31));
            }
            bits &= (1 << left) - 1;
        }
        if (left > 0) s.append(ALPHABET.charAt((bits << (5 - left)) & 31));
        return s.toString();
    }

    /** Le code à six chiffres d'un moment donné (RFC 6238, celui de toutes les applications d'authentification). */
    static String code(byte[] secret, long step) throws GeneralSecurityException {
        Mac mac = Mac.getInstance("HmacSHA1");
        mac.init(new SecretKeySpec(secret, "HmacSHA1"));
        byte[] h = mac.doFinal(ByteBuffer.allocate(8).putLong(step).array());
        int at = h[h.length - 1] & 15;
        int n = ByteBuffer.wrap(h, at, 4).getInt() & 0x7fffffff;
        return String.format(Locale.ROOT, "%06d", n % 1_000_000);
    }

    /** Le moment auquel ce code correspond, ou -1. Un code déjà utilisé (`last`) ne sert pas deux fois. */
    static long match(byte[] secret, String typed, long seconds, long last) throws GeneralSecurityException {
        String clean = typed.replaceAll("\\s", "");
        if (!clean.matches("[0-9]{6}")) return -1;
        long now = seconds / STEP;
        for (long step = now - 1; step <= now + 1; step++)
            if (step > last && same(code(secret, step), clean)) return step;
        return -1;
    }

    /** Un code de secours : 50 bits au hasard, écrits « ABCDE-FGHIJ ». */
    static String recovery() {
        String s = base32(random(7)).substring(0, 10);
        return s.substring(0, 5) + "-" + s.substring(5);
    }

    /** On ne garde que l'empreinte d'un code de secours : le fichier ne permet pas de le retrouver. */
    static String print(String id, String recovery) throws GeneralSecurityException {
        String clean = recovery.toUpperCase(Locale.ROOT).replaceAll("[^A-Z2-7]", "");
        return base32(MessageDigest.getInstance("SHA-256").digest((id + ":" + clean).getBytes(java.nio.charset.StandardCharsets.UTF_8)));
    }

    static boolean same(String a, String b) {
        return MessageDigest.isEqual(a.getBytes(), b.getBytes());
    }

    /** Ce qui ne va pas dans le code que tu choisis, ou `null`. */
    static String weak(String code) {
        if (!code.matches("[0-9]{6,12}")) return "Entre 6 et 12 chiffres";
        // 000000, 123456, 987654 : les premiers qu'on essaie.
        int step = code.charAt(1) - code.charAt(0);
        for (int i = 1; i < code.length(); i++) if (code.charAt(i) - code.charAt(i - 1) != step) return null;
        return Math.abs(step) <= 1 ? "Trop facile à deviner" : null;
    }

    /** L'empreinte de ton code : lente exprès, et différente pour chaque compte. */
    static String pin(String code, byte[] salt) throws GeneralSecurityException {
        return base32(slow(code.toCharArray(), salt, 100_000));
    }

    private static byte[] slow(char[] secret, byte[] salt, int rounds) throws GeneralSecurityException {
        PBEKeySpec spec = new PBEKeySpec(secret, salt, rounds, 256);
        try {
            return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded();
        } finally {
            spec.clearPassword();
        }
    }

    /** Ferme la copie de secours avec ta phrase de passe (PBKDF2, puis AES-256-GCM). */
    static byte[] seal(byte[] plain, char[] phrase) throws GeneralSecurityException {
        byte[] salt = random(16), iv = random(12);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.writeBytes(MAGIC);
        out.writeBytes(salt);
        out.writeBytes(iv);
        out.writeBytes(aes(Cipher.ENCRYPT_MODE, phrase, salt, iv, plain));
        return out.toByteArray();
    }

    static byte[] unseal(byte[] file, char[] phrase) throws GeneralSecurityException {
        ByteBuffer in = ByteBuffer.wrap(file);
        byte[] magic = new byte[8], salt = new byte[16], iv = new byte[12];
        if (file.length < 52) throw new GeneralSecurityException("Ce fichier n'est pas une copie de secours de Prisme.");
        in.get(magic).get(salt).get(iv);
        if (!MessageDigest.isEqual(magic, MAGIC)) throw new GeneralSecurityException("Ce fichier n'est pas une copie de secours de Prisme.");
        byte[] body = new byte[in.remaining()];
        in.get(body);
        try {
            return aes(Cipher.DECRYPT_MODE, phrase, salt, iv, body);
        } catch (GeneralSecurityException e) {
            throw new GeneralSecurityException("Phrase de passe incorrecte, ou fichier abîmé.");
        }
    }

    private static byte[] aes(int mode, char[] phrase, byte[] salt, byte[] iv, byte[] data) throws GeneralSecurityException {
        byte[] key = slow(phrase, salt, ROUNDS);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(mode, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
        c.updateAAD(MAGIC);
        return c.doFinal(data);
    }
}
