package dev.k0rbi02.dictate

import android.app.Activity
import android.content.Intent
import android.speech.RecognizerIntent
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class ListenArgs {
    var language: String = "de-DE"
    var prompt: String? = null
}

/** Spracheingabe von Android: ein Satz pro Aufruf, das System kümmert sich um Mikrofon und Erkennung. */
@TauriPlugin
class DictatePlugin(private val activity: Activity) : Plugin(activity) {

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
