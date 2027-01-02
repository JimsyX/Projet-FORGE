package app.prisme;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import org.junit.Test;

public class CodesTest {
    private static final byte[] SECRET = "12345678901234567890".getBytes(StandardCharsets.US_ASCII);

    /** Les exemples officiels de la RFC 6238 (les six derniers chiffres). */
    @Test
    public void codesOfficiels() throws Exception {
        long[] at = {59, 1111111109L, 1111111111L, 1234567890L, 2000000000L, 20000000000L};
        String[] codes = {"287082", "081804", "050471", "005924", "279037", "353130"};
        for (int i = 0; i < at.length; i++) assertEquals(codes[i], Codes.code(SECRET, at[i] / 30));
    }

    /** Les exemples officiels de la RFC 4648, sans les « = ». */
    @Test
    public void base32Officiel() {
        String[] in = {"", "f", "fo", "foo", "foob", "fooba", "foobar"};
        String[] out = {"", "MY", "MZXQ", "MZXW6", "MZXW6YQ", "MZXW6YTB", "MZXW6YTBOI"};
        for (int i = 0; i < in.length; i++) assertEquals(out[i], Codes.base32(in[i].getBytes(StandardCharsets.US_ASCII)));
    }

    @Test
    public void unCodeNeSertQuUneFois() throws Exception {
        long step = Codes.match(SECRET, "287 082", 59, 0);
        assertEquals(1, step);
        assertEquals(-1, Codes.match(SECRET, "287082", 59, step));
    }

    @Test
    public void unPeuEnRetardMaisPasTrop() throws Exception {
        assertEquals(1, Codes.match(SECRET, "287082", 89, 0));
        assertEquals(-1, Codes.match(SECRET, "287082", 95, 0));
        for (String bad : new String[] {"", "28708", "2870820", "abcdef", "٢٨٧٠٨٢"}) assertEquals(-1, Codes.match(SECRET, bad, 59, 0));
    }

    @Test
    public void codeDeSecours() throws Exception {
        String c = Codes.recovery();
        assertTrue(c, c.matches("[A-Z2-7]{5}-[A-Z2-7]{5}"));
        assertEquals(Codes.print("a", c), Codes.print("a", " " + c.toLowerCase().replace("-", "") + " "));
        assertNotEquals(Codes.print("a", c), Codes.print("b", c));
    }

    /** La même empreinte que dans `codes.rs` : une copie faite sur l'un garde son code sur l'autre. */
    @Test
    public void tonCode() throws Exception {
        byte[] salt = "0123456789abcdef".getBytes(StandardCharsets.US_ASCII);
        assertEquals("V3Q6CNMPHXZXZ2QU4WVVENNSSKFXKPCXZKJ3TRBD4YKBVIJN6NOA", Codes.pin("271828", salt));
        for (String bad : new String[] {"", "12345", "1234567890123", "000000", "123456", "987654", "12a456", "٢٧١٨٢٨"}) assertNotNull(bad, Codes.weak(bad));
        for (String good : new String[] {"271828", "112233", "135790"}) assertNull(good, Codes.weak(good));
    }

    @Test
    public void copieFermeePuisOuverte() throws Exception {
        byte[] sealed = Codes.seal(SECRET, "une phrase assez longue".toCharArray());
        assertArrayEquals(SECRET, Codes.unseal(sealed, "une phrase assez longue".toCharArray()));
        assertThrows(GeneralSecurityException.class, () -> Codes.unseal(sealed, "une autre phrase".toCharArray()));
        byte[] changed = sealed.clone();
        changed[changed.length - 1] ^= 1;
        assertThrows(GeneralSecurityException.class, () -> Codes.unseal(changed, "une phrase assez longue".toCharArray()));
        assertThrows(GeneralSecurityException.class, () -> Codes.unseal(new byte[3], "x".toCharArray()));
        assertThrows(GeneralSecurityException.class, () -> Codes.unseal(new byte[80], "x".toCharArray()));
    }

    /** Faite par `codes.rs` (Ubuntu) ; celle d'ici s'ouvre là-bas. */
    @Test
    public void uneCopieFaiteSurUbuntuSOuvreIci() throws Exception {
        byte[] sealed = java.util.Base64.getDecoder().decode("UFJJU01FMDFDj3xohDvVvdFzr3Vb2jt3txhBApwFGa3UouAVEt77eBvKesLMHHB+lT1BRnP1xC4sG7MDtJ2hASo2saxF");
        assertEquals("Écrit sur Ubuntu", new String(Codes.unseal(sealed, "une phrase assez longue, été".toCharArray()), java.nio.charset.StandardCharsets.UTF_8));
    }
}
