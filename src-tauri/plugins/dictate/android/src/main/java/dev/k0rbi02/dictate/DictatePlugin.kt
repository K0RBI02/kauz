package dev.k0rbi02.dictate

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.ContentValues
import android.graphics.Color
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintDocumentAdapter
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.print.KauzPdfWriter
import android.print.PrintAttributes
import android.print.PrintManager
import androidx.core.content.FileProvider
import java.io.File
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
                pm.print(name, whitePaper(w, w.createPrintDocumentAdapter(name)), attrs)
                invoke.resolve()
            } catch (e: Exception) {
                invoke.reject(e.message ?: "Drucken geht gerade nicht")
            }
        }
    }

    /**
     * Seite direkt als PDF speichern, ohne Druckdialog: landet unter „Downloads“ und wird
     * gleich mit dem PDF-Programm geöffnet. Inhalt wie beim Drucken (nur das Blatt, A4).
     */
    @Command
    fun savePdf(invoke: Invoke) {
        val args = invoke.parseArgs(PrintArgs::class.java)
        activity.runOnUiThread {
            try {
                val w = web ?: throw IllegalStateException("Ansicht nicht bereit")
                val name = fileName(args.title)
                val tmp = File(activity.cacheDir, "pdf").apply { mkdirs() }.let { File(it, name) }
                val attrs = PrintAttributes.Builder()
                    .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                    .setResolution(PrintAttributes.Resolution("pdf", "pdf", 600, 600))
                    .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
                    .build()
                KauzPdfWriter(attrs).write(whitePaper(w, w.createPrintDocumentAdapter(name)), tmp) { err ->
                    if (err != null) {
                        invoke.reject(err)
                        return@write
                    }
                    Thread {
                        try {
                            val uri = publish(tmp, name)
                            activity.runOnUiThread { openPdf(uri) }
                            val r = JSObject()
                            r.put("name", name)
                            invoke.resolve(r)
                        } catch (e: Exception) {
                            invoke.reject(e.message ?: "PDF konnte nicht gespeichert werden")
                        }
                    }.start()
                }
            } catch (e: Exception) {
                invoke.reject(e.message ?: "PDF geht gerade nicht")
            }
        }
    }

    /**
     * PDF der Seite nur für die Vorschau in der App: wird im Cache geschrieben und als Base64
     * zurückgegeben (nicht in „Downloads“, kein PDF-Programm). Inhalt wie beim Drucken.
     */
    @Command
    fun previewPdf(invoke: Invoke) {
        activity.runOnUiThread {
            try {
                val w = web ?: throw IllegalStateException("Ansicht nicht bereit")
                val tmp = File(activity.cacheDir, "pdf").apply { mkdirs() }.let { File(it, "vorschau.pdf") }
                val attrs = PrintAttributes.Builder()
                    .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                    .setResolution(PrintAttributes.Resolution("pdf", "pdf", 600, 600))
                    .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
                    .build()
                KauzPdfWriter(attrs).write(whitePaper(w, w.createPrintDocumentAdapter("vorschau")), tmp) { err ->
                    if (err != null) {
                        invoke.reject(err)
                        return@write
                    }
                    Thread {
                        try {
                            val r = JSObject()
                            r.put("data", android.util.Base64.encodeToString(tmp.readBytes(), android.util.Base64.NO_WRAP))
                            invoke.resolve(r)
                        } catch (e: Exception) {
                            invoke.reject(e.message ?: "Vorschau geht gerade nicht")
                        }
                    }.start()
                }
            } catch (e: Exception) {
                invoke.reject(e.message ?: "Vorschau geht gerade nicht")
            }
        }
    }

    /**
     * Android füllt die Seitenränder beim Drucken mit der Hintergrundfarbe der Webansicht
     * (Papierton der App). Für Druck und PDF solange auf Weiß stellen, danach zurück.
     */
    private fun whitePaper(w: WebView, inner: PrintDocumentAdapter): PrintDocumentAdapter {
        w.setBackgroundColor(Color.WHITE)
        return object : PrintDocumentAdapter() {
            override fun onStart() = inner.onStart()
            override fun onLayout(old: PrintAttributes?, new: PrintAttributes?, cancel: CancellationSignal?, cb: PrintDocumentAdapter.LayoutResultCallback?, extras: Bundle?) =
                inner.onLayout(old, new, cancel, cb, extras)
            override fun onWrite(pages: Array<out PageRange>?, dest: ParcelFileDescriptor?, cancel: CancellationSignal?, cb: PrintDocumentAdapter.WriteResultCallback?) =
                inner.onWrite(pages, dest, cancel, cb)
            override fun onFinish() {
                inner.onFinish()
                activity.runOnUiThread { w.setBackgroundColor(Color.parseColor("#F2F3F1")) }
            }
        }
    }

    private fun fileName(title: String): String {
        val base = title.replace(Regex("[\\/:*?\"<>|\n\r\t]"), " ").trim().ifBlank { "Kauz" }.take(80)
        return "$base.pdf"
    }

    /** In „Downloads“ ablegen (ab Android 10 ohne Berechtigung), sonst im App-Ordner. */
    private fun publish(tmp: File, name: String): Uri {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val cr = activity.contentResolver
            val v = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, name)
                put(MediaStore.Downloads.MIME_TYPE, "application/pdf")
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v) ?: throw IllegalStateException("Downloads nicht erreichbar")
            cr.openOutputStream(uri)!!.use { out -> tmp.inputStream().use { it.copyTo(out) } }
            v.clear()
            v.put(MediaStore.Downloads.IS_PENDING, 0)
            cr.update(uri, v, null, null)
            tmp.delete()
            return uri
        }
        val dir = activity.getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS) ?: activity.filesDir
        val out = File(dir, name)
        tmp.copyTo(out, overwrite = true)
        tmp.delete()
        // FileProvider der App (von Tauri angelegt, deckt den externen Speicher ab)
        return FileProvider.getUriForFile(activity, activity.packageName + ".fileprovider", out)
    }

    private fun openPdf(uri: Uri) {
        try {
            val i = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/pdf")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(i)
        } catch (_: Exception) {
            // kein PDF-Programm: Datei liegt trotzdem in Downloads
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
