package dev.k0rbi02.dictate

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.print.PrintAttributes
import android.print.PrintManager
import android.speech.RecognizerIntent
import android.webkit.WebView
import androidx.core.view.WindowCompat
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class PrintArgs {
    var title: String = "Kauz"
}

@InvokeArg
class ListenArgs {
    var language: String = "de-DE"
    var prompt: String? = null
}

/**
 * Android-Anbindung von Kauz: Spracheingabe (ein Satz pro Aufruf), „Teilen mit Kauz“ aus anderen Apps
 * und dunkle Symbole in der hellen Statusleiste.
 */
@TauriPlugin
class DictatePlugin(private val activity: Activity) : Plugin(activity) {

    private var pendingShare: String? = null
    private var web: WebView? = null

    override fun load(webView: WebView) {
        super.load(webView)
        web = webView
        activity.runOnUiThread {
            try {
                WindowCompat.getInsetsController(activity.window, activity.window.decorView).isAppearanceLightStatusBars = true
                WindowCompat.getInsetsController(activity.window, activity.window.decorView).isAppearanceLightNavigationBars = true
            } catch (_: Exception) {}
        }
        takeShare(activity.intent)
    }

    override fun onNewIntent(intent: Intent) {
        if (takeShare(intent)) {
            val r = JSObject()
            r.put("text", pendingShare ?: "")
            trigger("shared", r)
        }
    }

    /** Text aus „Teilen“ einer anderen App merken. */
    private fun takeShare(intent: Intent?): Boolean {
        if (intent?.action != Intent.ACTION_SEND) return false
        val text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return false
        val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT)
        pendingShare = if (!subject.isNullOrBlank() && !text.startsWith(subject)) "$subject\n$text" else text
        intent.action = null
        return true
    }

    /**
     * Seite über den Druckdienst von Android ausgeben: drucken oder „Als PDF speichern“.
     * Gedruckt wird der WebView mit den Druck-Stilen der App (nur das Dokument, A4).
     */
    @Command
    fun printPage(invoke: Invoke) {
        val args = invoke.parseArgs(PrintArgs::class.java)
        activity.runOnUiThread {
            try {
                val w = web ?: throw IllegalStateException("Ansicht nicht bereit")
                val name = args.title.ifBlank { "Kauz" }
                val pm = activity.getSystemService(Context.PRINT_SERVICE) as PrintManager
                val attrs = PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build()
                pm.print(name, w.createPrintDocumentAdapter(name), attrs)
                invoke.resolve()
            } catch (e: Exception) {
                invoke.reject(e.message ?: "Drucken geht gerade nicht")
            }
        }
    }

    /** Geteilten Text abholen (einmalig). */
    @Command
    fun shared(invoke: Invoke) {
        val r = JSObject()
        r.put("text", pendingShare ?: "")
        pendingShare = null
        invoke.resolve(r)
    }

    private fun intent(language: String, prompt: String?): Intent =
        Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, language)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            if (prompt != null) putExtra(RecognizerIntent.EXTRA_PROMPT, prompt)
        }

    @Command
    fun available(invoke: Invoke) {
        val ok = intent("de-DE", null).resolveActivity(activity.packageManager) != null
        val r = JSObject()
        r.put("available", ok)
        invoke.resolve(r)
    }

    @Command
    fun listen(invoke: Invoke) {
        val args = invoke.parseArgs(ListenArgs::class.java)
        try {
            startActivityForResult(invoke, intent(args.language, args.prompt), "onListened")
        } catch (e: Exception) {
            invoke.reject("Auf diesem Handy ist keine Spracheingabe installiert (z. B. die Google-App).")
        }
    }

    @ActivityCallback
    fun onListened(invoke: Invoke, result: ActivityResult) {
        val r = JSObject()
        if (result.resultCode != Activity.RESULT_OK) {
            r.put("cancelled", true)
            r.put("text", "")
            invoke.resolve(r)
            return
        }
        val list = result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
        r.put("cancelled", false)
        r.put("text", list?.firstOrNull() ?: "")
        invoke.resolve(r)
    }
}
