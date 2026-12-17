package app.omux.android;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.SystemClock;
import android.text.TextUtils;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.TextView;

import androidx.test.core.app.ActivityScenario;
import androidx.test.core.app.ApplicationProvider;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Predicate;

import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

public final class PairingSuccessTest {
    private SharedPreferences pairingPreferences;
    private String previousPairing;

    @Before
    public void startWithNoSavedDevice() {
        Context context = ApplicationProvider.getApplicationContext();
        pairingPreferences = context.getSharedPreferences("omux-mobile-pairing", Context.MODE_PRIVATE);
        previousPairing = pairingPreferences.getString("link", null);
        assertTrue(pairingPreferences.edit().remove("link").commit());
    }

    @After
    public void restoreSavedDevice() {
        if (pairingPreferences != null) {
            assertTrue(pairingPreferences.edit().putString("link", previousPairing).commit());
        }
    }

    @Test
    public void directConnectionOpensTerminalList() throws Exception {
        verifyTerminalList(false);
    }

    @Test
    public void alternateAddressOpensTerminalListAfterFirstAddressFails() throws Exception {
        verifyTerminalList(true);
    }

    private static void verifyTerminalList(boolean tryUnavailableAddress) throws Exception {
        try (PairingHostFixture host = new PairingHostFixture();
             ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            activity.onActivity(screen -> click(screen.getWindow().getDecorView(), "Add Device"));
            if (tryUnavailableAddress) {
                connect(activity, host.link("127.0.0.2"));
                awaitView(activity, host, "network error on Add Device", root ->
                        find(root, Button.class, button -> hasText(button, "Connect")) != null
                                && find(root, TextView.class, text -> text.getText().toString()
                                .startsWith("Couldn’t reach the Mac.")) != null);
            }

            connect(activity, host.link("127.0.0.1"));
            awaitView(activity, host, "terminal list with the host's terminal", root ->
                    find(root, TextView.class, text -> hasText(text, "Terminals")) != null
                            && find(root, TextView.class, text -> hasText(text, PairingHostFixture.TITLE)) != null);
            host.checkListed();
        }
    }

    private static void connect(ActivityScenario<MainActivity> activity, String link) {
        activity.onActivity(screen -> {
            View root = screen.getWindow().getDecorView();
            EditText field = find(root, EditText.class, view -> TextUtils.equals("Pairing link", view.getHint()));
            assertNotNull("Pairing link field", field);
            field.setText(link);
            click(root, "Connect");
        });
    }

    private static void click(View root, String name) {
        Button button = find(root, Button.class, view -> hasText(view, name));
        assertNotNull(name + " button", button);
        assertTrue(name + " button did not accept the action", button.isEnabled() && button.performClick());
    }

    private static void awaitView(ActivityScenario<MainActivity> activity, PairingHostFixture host,
                                  String expected, Predicate<View> condition) throws Exception {
        long deadline = SystemClock.elapsedRealtime() + 15_000;
        do {
            host.checkFailure();
            AtomicBoolean visible = new AtomicBoolean();
            activity.onActivity(screen -> visible.set(condition.test(screen.getWindow().getDecorView())));
            if (visible.get()) return;
            SystemClock.sleep(50);
        } while (SystemClock.elapsedRealtime() < deadline);
        host.checkFailure();
        fail("Timed out waiting for " + expected);
    }

    private static boolean hasText(TextView view, String text) {
        return text.contentEquals(view.getText());
    }

    private static <T extends View> T find(View root, Class<T> type, Predicate<T> condition) {
        if (type.isInstance(root) && root.isShown() && condition.test(type.cast(root))) return type.cast(root);
        if (root instanceof ViewGroup group) {
            for (int index = 0; index < group.getChildCount(); index++) {
                T match = find(group.getChildAt(index), type, condition);
                if (match != null) return match;
            }
        }
        return null;
    }
}
