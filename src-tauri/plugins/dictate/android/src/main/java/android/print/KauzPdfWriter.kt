// Liegt bewusst im Paket android.print: Die Rückmelde-Klassen des Druckdienstes haben keinen
// öffentlichen Konstruktor im SDK. Von hier aus lässt sich eine Seite ohne Druckdialog direkt
// als PDF-Datei schreiben (bewährter Weg, den viele Apps nutzen).
package android.print

import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import java.io.File

class KauzPdfWriter(private val attrs: PrintAttributes) {
    fun write(adapter: PrintDocumentAdapter, file: File, done: (String?) -> Unit) {
        adapter.onStart()
        adapter.onLayout(null, attrs, null, object : PrintDocumentAdapter.LayoutResultCallback() {
            override fun onLayoutFinished(info: PrintDocumentInfo, changed: Boolean) {
                val pfd = try {
                    ParcelFileDescriptor.open(
                        file,
                        ParcelFileDescriptor.MODE_CREATE or ParcelFileDescriptor.MODE_TRUNCATE or ParcelFileDescriptor.MODE_READ_WRITE
                    )
                } catch (e: Exception) {
                    done(e.message ?: "Datei nicht anlegbar")
                    return
                }
                adapter.onWrite(arrayOf(PageRange.ALL_PAGES), pfd, CancellationSignal(), object : PrintDocumentAdapter.WriteResultCallback() {
                    override fun onWriteFinished(pages: Array<PageRange>) {
                        pfd.close()
                        adapter.onFinish()
                        done(null)
                    }

                    override fun onWriteFailed(error: CharSequence?) {
                        pfd.close()
                        adapter.onFinish()
                        done(error?.toString() ?: "PDF konnte nicht geschrieben werden")
                    }
                })
            }

            override fun onLayoutFailed(error: CharSequence?) {
                adapter.onFinish()
                done(error?.toString() ?: "Seite konnte nicht aufbereitet werden")
            }
        }, null)
    }
}
