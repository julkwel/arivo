package expo.modules.invoiceocr

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileOutputStream
import kotlin.math.max
import kotlin.math.min

/** Reads the text of an image on the device and returns its lines with their position. */
class InvoiceOcrModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("InvoiceOcr")

    AsyncFunction("recognize") { uri: String, promise: Promise ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val image = try {
        // Applies the photo's EXIF rotation: positions are those of the upright image.
        InputImage.fromFilePath(context, Uri.parse(uri))
      } catch (e: Exception) {
        promise.reject("ERR_IMAGE", "Cannot open the image", e)
        return@AsyncFunction
      }
      val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
      recognizer.process(image)
        .addOnSuccessListener { text ->
          val lines = text.textBlocks.flatMap { it.lines }.map { line ->
            val box = line.boundingBox
            mapOf(
              "text" to line.text,
              "x" to (box?.left ?: 0),
              "y" to (box?.top ?: 0),
              "width" to (box?.width() ?: 0),
              "height" to (box?.height() ?: 0),
              "angle" to line.angle.toDouble()
            )
          }
          promise.resolve(lines)
          recognizer.close()
        }
        .addOnFailureListener { e ->
          promise.reject("ERR_OCR", e.message ?: "Text recognition failed", e)
          recognizer.close()
        }
    }

    // Draws the first pages of a PDF as images (the system's renderer, nothing to download),
    // saved in the app's cache, to be read like photos.
    AsyncFunction("pdfPages") { uri: String, maxPages: Int ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val fd = try {
        context.contentResolver.openFileDescriptor(Uri.parse(uri), "r")
      } catch (e: Exception) {
        null
      } ?: throw CodedException("ERR_PDF", "Cannot open the PDF", null)
      val renderer = try {
        PdfRenderer(fd)
      } catch (e: Exception) {
        fd.close()
        // Damaged or protected by a password.
        throw CodedException("ERR_PDF", "Cannot read the PDF", e)
      }
      try {
        (0 until min(renderer.pageCount, maxPages)).map { i ->
          val page = renderer.openPage(i)
          try {
            // About 200 dpi (a page is measured in 1/72 inch), at most 3000 px on its long side.
            val scale = min(200f / 72f, 3000f / max(page.width, page.height))
            val width = (page.width * scale).toInt()
            val height = (page.height * scale).toInt()
            val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            bitmap.eraseColor(Color.WHITE)
            page.render(bitmap, null, Matrix().apply { setScale(scale, scale) }, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
            val file = File(context.cacheDir, "invoice-${System.currentTimeMillis()}-$i.png")
            FileOutputStream(file).use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
            bitmap.recycle()
            mapOf("uri" to Uri.fromFile(file).toString(), "width" to width, "height" to height)
          } finally {
            page.close()
          }
        }
      } finally {
        // Also closes the file it was given.
        renderer.close()
      }
    }
  }
}
