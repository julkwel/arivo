package expo.modules.invoiceocr

import android.net.Uri
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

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
  }
}
