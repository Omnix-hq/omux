package app.omux.android;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;

import androidx.annotation.RequiresApi;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;

final class TrustedQuestionUnlock {
    private static final String STORE = "AndroidKeyStore";
    private static final String ALIAS = "omux-trusted-question-v1";
    private static final String ALGORITHM = "SHA256withECDSA";
    private static final long IDLE_MS = 5 * 60_000L;

    private final String grant;
    private final long lastUse;

    private TrustedQuestionUnlock(String grant, long now) {
        this.grant = grant;
        this.lastUse = now;
    }

    boolean permits(String currentGrant, long now) {
        return grant.equals(currentGrant) && now >= lastUse && now - lastUse < IDLE_MS;
    }

    TrustedQuestionUnlock renew(String currentGrant, long now) {
        return permits(currentGrant, now) ? new TrustedQuestionUnlock(grant, now) : null;
    }

    @RequiresApi(30)
    static Challenge prepare(String grant) throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance(STORE);
        store.load(null);
        try {
            KeyStore.PrivateKeyEntry entry = (KeyStore.PrivateKeyEntry) store.getEntry(ALIAS, null);
            if (entry != null) {
                return new Challenge(grant, new KeyPair(entry.getCertificate().getPublicKey(), entry.getPrivateKey()));
            }
        } catch (KeyPermanentlyInvalidatedException invalidated) {
            // Enrollment changed. A replacement still requires its own biometric prompt.
            store.deleteEntry(ALIAS);
        }
        KeyPairGenerator generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, STORE);
        generator.initialize(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setUserAuthenticationRequired(true)
                .setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
                .setInvalidatedByBiometricEnrollment(true)
                .build());
        return new Challenge(grant, generator.generateKeyPair());
    }

    static final class Challenge {
        private final String grant;
        private final PublicKey publicKey;
        private final byte[] nonce = new byte[32];
        private Signature signer;

        Challenge(String grant, KeyPair key) throws GeneralSecurityException {
            this.grant = grant;
            publicKey = key.getPublic();
            new SecureRandom().nextBytes(nonce);
            signer = Signature.getInstance(ALGORITHM);
            signer.initSign(key.getPrivate());
        }

        Signature signer() {
            return signer;
        }

        // Android authorizes one specific signing operation. Never accept a different or reused operation.
        TrustedQuestionUnlock finish(Signature authenticated, long now) throws GeneralSecurityException {
            Signature expected = signer;
            signer = null;
            if (authenticated == null || authenticated != expected) return null;
            byte[] session = grant.getBytes(StandardCharsets.UTF_8);
            authenticated.update(nonce);
            authenticated.update(session);
            byte[] proof = authenticated.sign();
            Signature verifier = Signature.getInstance(ALGORITHM);
            verifier.initVerify(publicKey);
            verifier.update(nonce);
            verifier.update(session);
            return verifier.verify(proof) ? new TrustedQuestionUnlock(grant, now) : null;
        }
    }
}
