package app.prisme;

import android.app.Activity;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

/** Un écran simple : un titre, des cartes, des boutons. Rien d'autre que les composants d'Android. */
abstract class Screen extends Activity {
    /** Les couleurs d'une application. */
    record Look(boolean light, int back, int card, int text, int soft, int accent, int onAccent, int warn) {}

    private LinearLayout column;
    private ScrollView scroll;
    private Runnable back;
    private Object backCallback;
    private String shown;

    abstract Look look();

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        Look l = look();
        column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        scroll = new ScrollView(this);
        scroll.setBackgroundColor(l.back());
        scroll.setFillViewport(true);
        scroll.setClipToPadding(false);
        scroll.addView(column);
        // Le contenu reste à l'écart de la caméra, des barres du téléphone et du clavier.
        scroll.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            }
            v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(), insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        setContentView(scroll);
        getWindow().setStatusBarColor(l.back());
        getWindow().setNavigationBarColor(l.back());
        if (l.light()) {
            if (Build.VERSION.SDK_INT >= 30) {
                int bars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                scroll.post(() -> getWindow().getInsetsController().setSystemBarsAppearance(bars, bars));
            } else {
                scroll.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
            }
        }
    }

    /** Vide l'écran et écrit son titre. `goBack` : où mène « retour » ; `null` à l'accueil, où il ferme l'application. */
    void page(String title, Runnable goBack) {
        InputMethodManager keyboard = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        keyboard.hideSoftInputFromWindow(scroll.getWindowToken(), 0);
        column.removeAllViews();
        int side = dp(20);
        column.setPadding(side, dp(20), side, dp(32));
        setBack(goBack);
        if (goBack != null) {
            Button b = link("‹ Retour", goBack);
            b.setContentDescription("Retour");
            column.addView(b);
        }
        TextView t = text(title, 28, look().text());
        t.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        if (Build.VERSION.SDK_INT >= 28) t.setAccessibilityHeading(true);
        column.addView(t, wide(0, 0, 0, 8));
        // Le même écran, redessiné, garde sa place.
        if (!title.equals(shown)) scroll.scrollTo(0, 0);
        shown = title;
    }

    void setBack(Runnable goBack) {
        back = goBack;
        if (Build.VERSION.SDK_INT < 33) return;
        OnBackInvokedDispatcher dispatcher = getOnBackInvokedDispatcher();
        if (backCallback != null) dispatcher.unregisterOnBackInvokedCallback((OnBackInvokedCallback) backCallback);
        backCallback = null;
        if (goBack != null) {
            OnBackInvokedCallback callback = goBack::run;
            dispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, callback);
            backCallback = callback;
        }
    }

    @Override
    public void onBackPressed() {
        if (back != null) back.run();
        else super.onBackPressed();
    }

    void add(View v) {
        column.addView(v, wide(0, 8, 0, 8));
    }

    LinearLayout.LayoutParams wide(int left, int top, int right, int bottom) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        p.setMargins(dp(left), dp(top), dp(right), dp(bottom));
        return p;
    }

    int dp(float value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    TextView text(String s, int size, int color) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(size);
        t.setTextColor(color);
        t.setLineSpacing(0, 1.15f);
        return t;
    }

    TextView para(String s) {
        return text(s, 16, look().text());
    }

    TextView soft(String s) {
        return text(s, 14, look().soft());
    }

    /** Un titre de partie, annoncé comme tel aux personnes qui écoutent l'écran. */
    TextView section(String s) {
        TextView t = text(s, 18, look().text());
        t.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        t.setPadding(0, dp(12), 0, 0);
        if (Build.VERSION.SDK_INT >= 28) t.setAccessibilityHeading(true);
        return t;
    }

    LinearLayout card(View... inside) {
        LinearLayout c = new LinearLayout(this);
        c.setOrientation(LinearLayout.VERTICAL);
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(look().card());
        shape.setCornerRadius(dp(18));
        c.setBackground(shape);
        c.setPadding(dp(18), dp(14), dp(18), dp(14));
        for (View v : inside) if (v != null) c.addView(v, wide(0, 4, 0, 4));
        return c;
    }

    Button button(String label, Runnable action) {
        return styled(label, action, look().accent(), look().onAccent());
    }

    Button quiet(String label, Runnable action) {
        int back = look().light() ? 0xFFE3EFE7 : 0xFF2A2F3F;
        return styled(label, action, back, look().text());
    }

    /** Un bouton sans fond, pour les gestes secondaires. */
    Button link(String label, Runnable action) {
        Button b = styled(label, action, 0, look().accent());
        b.setPadding(0, 0, 0, 0);
        b.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        return b;
    }

    private Button styled(String label, Runnable action, int back, int front) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(16);
        b.setTextColor(front);
        b.setMinHeight(dp(48));
        b.setStateListAnimator(null);
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(back);
        shape.setCornerRadius(dp(24));
        GradientDrawable mask = new GradientDrawable();
        mask.setColor(0xFFFFFFFF);
        mask.setCornerRadius(dp(24));
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33808080), shape, mask));
        b.setOnClickListener(v -> action.run());
        return b;
    }

    EditText field(String hint, int inputType) {
        EditText e = new EditText(this);
        e.setHint(hint);
        e.setInputType(inputType);
        e.setTextSize(18);
        e.setTextColor(look().text());
        e.setHintTextColor(look().soft());
        e.setMinHeight(dp(48));
        // Ce que tu écris ici n'est pas proposé par le gestionnaire de mots de passe d'une autre entreprise.
        e.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        return e;
    }

    /** Dit ce qui ne va pas dans un champ. Android ne montre le message que si ce champ est choisi : on y amène donc. */
    void wrong(EditText field, String why) {
        field.setError(why);
        field.requestFocus();
    }

    void say(String s) {
        Toast.makeText(this, s, Toast.LENGTH_LONG).show();
    }

    static String why(Throwable e) {
        return e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
    }
}
