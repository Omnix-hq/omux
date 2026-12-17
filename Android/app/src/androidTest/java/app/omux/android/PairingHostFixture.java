package app.omux.android;

import org.bouncycastle.tls.CipherSuite;
import org.bouncycastle.tls.PSKTlsServer;
import org.bouncycastle.tls.ProtocolVersion;
import org.bouncycastle.tls.TlsPSKIdentityManager;
import org.bouncycastle.tls.TlsServerProtocol;
import org.bouncycastle.tls.crypto.impl.bc.BcTlsCrypto;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStreamReader;
import java.math.BigInteger;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.AlgorithmParameters;
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPublicKeySpec;
import java.util.Arrays;
import java.util.Base64;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/** Implements the desktop pairing protocol on loopback for the Android UI tests. */
final class PairingHostFixture implements AutoCloseable {
    static final String TITLE = "Fixture terminal";
    private static final byte[] IDENTITY = "omux-mobile-v2".getBytes(StandardCharsets.UTF_8);
    private final byte[] invitationKey = new byte[32];
    private final byte[] deviceKey = new byte[32];
    private final ServerSocket listener = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"));
    private final CompletableFuture<Void> listed = new CompletableFuture<>();
    private final Thread worker;
    private volatile Socket current;

    PairingHostFixture() throws IOException {
        SecureRandom random = new SecureRandom();
        random.nextBytes(invitationKey);
        random.nextBytes(deviceKey);
        listener.setSoTimeout(30_000);
        worker = new Thread(() -> {
            try {
                serve();
            } catch (Exception | AssertionError error) {
                listed.completeExceptionally(error);
            }
        }, "Omux pairing test host");
        worker.setDaemon(true);
        worker.start();
    }

    String link(String address) {
        // The listener accepts 127.0.0.1 only. The same port on 127.0.0.2 refuses connections.
        return new Pairing(address, listener.getLocalPort(), invitationKey, true).link();
    }

    private void serve() throws Exception {
        PublicKey phone;
        try (Peer invite = accept(invitationKey)) {
            JSONObject redeem = invite.read();
            assertEquals("redeem", redeem.getString("operation"));
            phone = publicKey(redeem.getString("bytes"));
            invite.reply(redeem, new JSONObject().put("pairingPort", listener.getLocalPort())
                    .put("pairingKey", Base64.getEncoder().encodeToString(deviceKey)));
        }
        try (Peer session = accept(deviceKey)) {
            JSONObject authenticate = session.read();
            assertEquals("authenticate", authenticate.getString("operation"));
            Signature signature = Signature.getInstance("SHA256withECDSA");
            signature.initVerify(phone);
            signature.update(session.proof);
            assertTrue("Android did not prove possession of the invited key",
                    signature.verify(Base64.getDecoder().decode(authenticate.getString("bytes"))));
            session.reply(authenticate, new JSONObject().put("accepted", true).put("viewOnly", true));

            JSONArray terminals = new JSONArray().put(new JSONObject()
                    .put("id", "a395f800-1906-4b1c-a12b-412f1c3c7e91").put("title", TITLE)
                    .put("directory", "/tmp/omux-pairing-fixture").put("isRunning", true));
            while (!listener.isClosed()) {
                JSONObject list = session.read();
                assertEquals("list", list.getString("operation"));
                session.reply(list, new JSONObject().put("sessions", terminals));
                listed.complete(null);
            }
        }
    }

    private Peer accept(byte[] key) throws IOException {
        Socket socket = listener.accept();
        current = socket;
        try {
            socket.setSoTimeout(15_000);
            return new Peer(socket, key);
        } catch (IOException | RuntimeException error) {
            socket.close();
            throw error;
        }
    }

    private static PublicKey publicKey(String encoded) throws Exception {
        byte[] point = Base64.getDecoder().decode(encoded);
        assertTrue("Expected an uncompressed P-256 point", point.length == 65 && point[0] == 4);
        ECPoint coordinates = new ECPoint(new BigInteger(1, Arrays.copyOfRange(point, 1, 33)),
                new BigInteger(1, Arrays.copyOfRange(point, 33, 65)));
        AlgorithmParameters parameters = AlgorithmParameters.getInstance("EC");
        parameters.init(new ECGenParameterSpec("secp256r1"));
        return KeyFactory.getInstance("EC").generatePublic(
                new ECPublicKeySpec(coordinates, parameters.getParameterSpec(ECParameterSpec.class)));
    }

    void checkFailure() throws Exception {
        if (listed.isCompletedExceptionally()) listed.get();
    }

    void checkListed() throws Exception {
        listed.get(2, TimeUnit.SECONDS);
    }

    @Override
    public void close() throws Exception {
        try (listener) {
            Socket socket = current;
            if (socket != null) socket.close();
        }
        worker.join(2_000);
    }

    private static final class Peer implements AutoCloseable {
        private final Socket socket;
        private final TlsServerProtocol tls;
        private final BufferedReader input;
        private byte[] proof;

        Peer(Socket socket, byte[] key) throws IOException {
            this.socket = socket;
            tls = new TlsServerProtocol(socket.getInputStream(), socket.getOutputStream());
            tls.accept(new PSKTlsServer(new BcTlsCrypto(new SecureRandom()), new TlsPSKIdentityManager() {
                @Override public byte[] getHint() { return null; }
                @Override public byte[] getPSK(byte[] identity) {
                    return Arrays.equals(identity, IDENTITY) ? key.clone() : null;
                }
            }) {
                @Override protected ProtocolVersion[] getSupportedVersions() { return ProtocolVersion.TLSv12.only(); }
                @Override protected int[] getSupportedCipherSuites() {
                    return new int[] {CipherSuite.TLS_ECDHE_PSK_WITH_CHACHA20_POLY1305_SHA256};
                }
                @Override public void notifyHandshakeComplete() throws IOException {
                    super.notifyHandshakeComplete();
                    proof = context.exportKeyingMaterial("EXPORTER-omux-device-proof-v2", new byte[0], 32);
                }
            });
            input = new BufferedReader(new InputStreamReader(tls.getInputStream(), StandardCharsets.UTF_8));
        }

        JSONObject read() throws Exception {
            String frame = input.readLine();
            if (frame == null) throw new EOFException("Android closed the fixture connection");
            return new JSONObject(frame);
        }

        void reply(JSONObject request, JSONObject response) throws Exception {
            response.put("id", request.getString("id"));
            tls.getOutputStream().write((response + "\n").getBytes(StandardCharsets.UTF_8));
            tls.getOutputStream().flush();
        }

        @Override public void close() throws IOException { socket.close(); }
    }
}
