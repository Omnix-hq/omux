package app.omux.android;

import java.io.IOException;
import java.net.ConnectException;
import java.net.NoRouteToHostException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;

final class PairingFeedback {
    static final String INVALID_LINK = "That pairing link is invalid. Scan the QR code or paste a new link from Mobile Access on your Mac.";

    private PairingFeedback() {}

    static String forConnectionFailure(Exception error) {
        if (error instanceof SocketTimeoutException) {
            return "The Mac didn’t respond. Check Wi-Fi or Tailscale, then try again.";
        }
        if (error instanceof ConnectException || error instanceof NoRouteToHostException
                || error instanceof UnknownHostException || error instanceof EmbeddedNetwork.RouteUnavailable) {
            return "Couldn’t reach the Mac. Check Wi-Fi or Tailscale and make sure Mobile Access is on.";
        }
        if (error instanceof DeviceRejected) {
            return "The Mac rejected this pairing. Open Mobile Access on your Mac and create a new invitation.";
        }
        return "Couldn’t connect to the Mac. Check Mobile Access and try again.";
    }

    static final class DeviceRejected extends IOException {
        DeviceRejected(Throwable cause) {
            super("The Mac rejected this device.", cause);
        }
    }
}
