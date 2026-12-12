package app.omux.android;

import org.junit.Test;

import java.io.EOFException;
import java.io.IOException;
import java.net.ConnectException;
import java.net.NoRouteToHostException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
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
