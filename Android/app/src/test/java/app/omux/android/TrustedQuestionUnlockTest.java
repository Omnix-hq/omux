package app.omux.android;

import org.junit.Test;

import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;

import static org.junit.Assert.*;

public final class TrustedQuestionUnlockTest {
    private static KeyPair key() throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(256);
        return generator.generateKeyPair();
    }

    @Test
    public void verifiedUnlockOnlyPermitsTheOriginalGrantAndCannotBeReplayed() throws Exception {
        var challenge = new TrustedQuestionUnlock.Challenge("grant", key());
        Signature operation = challenge.signer();
        var unlocked = challenge.finish(operation, 100);
        assertNotNull(unlocked);
        assertTrue(unlocked.permits("grant", 100));
        assertFalse(unlocked.permits("different", 100));
        assertFalse(unlocked.permits(null, 100));
        assertNull(challenge.finish(operation, 100));
    }

    @Test
    public void missingOrSubstitutedOperationCannotUnlockEvenWithTheSameKey() throws Exception {
        KeyPair pair = key();
        var first = new TrustedQuestionUnlock.Challenge("grant", pair);
        var second = new TrustedQuestionUnlock.Challenge("grant", pair);
        Signature original = first.signer();
        assertNull(first.finish(second.signer(), 100));
        assertNull(first.finish(original, 100));
        assertNull(second.finish(null, 100));
    }

    @Test
    public void failedSignatureVerificationCannotUnlock() throws Exception {
        KeyPair mismatched = new KeyPair(key().getPublic(), key().getPrivate());
        var challenge = new TrustedQuestionUnlock.Challenge("grant", mismatched);
        assertNull(challenge.finish(challenge.signer(), 100));
    }

    @Test
    public void onlyAnUnexpiredMatchingGrantCanRenewTheFiveMinuteWindow() throws Exception {
        var challenge = new TrustedQuestionUnlock.Challenge("grant", key());
        var unlocked = challenge.finish(challenge.signer(), 100);
        assertFalse(unlocked.permits("grant", 99));
        assertTrue(unlocked.permits("grant", 300099));
        assertFalse(unlocked.permits("grant", 300100));
        assertNull(unlocked.renew("grant", 300100));
        assertNull(unlocked.renew("different", 101));
        var renewed = unlocked.renew("grant", 200000);
        assertTrue(renewed.permits("grant", 499999));
        assertFalse(renewed.permits("grant", 500000));
    }
}
