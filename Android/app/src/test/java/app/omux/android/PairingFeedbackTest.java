package app.omux.android;

import org.junit.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.NoRouteToHostException;
import java.net.Socket;
import java.net.SocketAddress;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

public final class PairingFeedbackTest {
    @Test
    public void invalidLinkPointsBackToTheMacInvitation() {
        assertTrue(PairingFeedback.INVALID_LINK.contains("pairing link is invalid"));
        assertTrue(PairingFeedback.INVALID_LINK.contains("Scan the QR code or paste a new link"));
    }

    @Test
    public void timeoutsAndUnreachableMacsGetNetworkAdvice() {
        String timeout = PairingFeedback.forConnectionFailure(new SocketTimeoutException());
        assertTrue(timeout.contains("didn’t respond"));
        assertTrue(timeout.contains("Wi-Fi or Tailscale"));

        String unreachable = PairingFeedback.forConnectionFailure(new ConnectException());
        assertTrue(unreachable.contains("Couldn’t reach the Mac"));
        assertTrue(unreachable.contains("Mobile Access is on"));
        assertEquals(unreachable, PairingFeedback.forConnectionFailure(new NoRouteToHostException()));
        assertEquals(unreachable, PairingFeedback.forConnectionFailure(new UnknownHostException()));
    }

    @Test
    public void embeddedBridgeDeclinesWithNetworkGuidance() throws IOException {
        var route = new EmbeddedNetwork.Route(12345, new byte[32]);
        var pairing = new Pairing("100.64.0.1", 443, new byte[32], false);
        try (var accepted = bridgeReply(new byte[]{1});
             var declined = bridgeReply(new byte[]{0});
             var disconnected = bridgeReply(new byte[0])) {
            route.connect(accepted, pairing, 100);
            for (var failure : new Socket[]{declined, disconnected}) {
                var error = assertThrows(EmbeddedNetwork.RouteUnavailable.class,
                        () -> route.connect(failure, pairing, 100));
                assertEquals(PairingFeedback.forConnectionFailure(new NoRouteToHostException()),
                        PairingFeedback.forConnectionFailure(error));
            }
        }
    }

    private static Socket bridgeReply(byte[] bytes) {
        return new Socket() {
            @Override public void connect(SocketAddress address, int timeout) {}
            @Override public void setSoTimeout(int timeout) {}
            @Override public InputStream getInputStream() { return new ByteArrayInputStream(bytes); }
            @Override public OutputStream getOutputStream() { return new ByteArrayOutputStream(); }
        };
    }

    @Test
    public void onlyExplicitDeviceRejectionSuggestsStartingOver() {
        String privateDetail = "fixture pairing token and hostname";
        IOException error = new IOException(privateDetail);
        String rejected = PairingFeedback.forConnectionFailure(new PairingFeedback.DeviceRejected(error));
        assertTrue(rejected.contains("create a new invitation"));
        assertFalse(rejected.contains(privateDetail));

        String generic = PairingFeedback.forConnectionFailure(error);
        assertFalse(generic.contains("create a new invitation"));
        assertFalse(generic.contains(privateDetail));
        assertEquals(generic, PairingFeedback.forConnectionFailure(new EOFException(privateDetail)));
    }
}
