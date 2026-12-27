package app.earmark.surround

import android.content.Context
import android.media.AudioAttributes
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager

/**
 * The tick under a tap, at a strength of our choosing. Android's ready-made effects come in fixed steps only: on a Pixel 7
 * CLOCK_TICK was slightly too weak and the next one slightly too strong. There (Vibrator.cpp in hardware/google/pixel) CLOCK_TICK
 * is the light tick at 0.5 and CONTEXT_CLICK the click at 0.5; these are the same two at 1.18 times that, the user's pick.
 */
object LightTouch {
    private const val SCALE = 0.59f

    /** For a cover going by under the finger: felt many times in one swipe, so far fainter than a tap. */
    private const val BRUSH_SCALE = 0.24f

    /** False when this phone can't, and nothing was played. */
    fun play(context: Context, bump: Boolean): Boolean =
        play(context, if (bump) VibrationEffect.Composition.PRIMITIVE_CLICK else VibrationEffect.Composition.PRIMITIVE_TICK, SCALE)

    fun brush(context: Context): Boolean = play(context, VibrationEffect.Composition.PRIMITIVE_TICK, BRUSH_SCALE)

    private fun play(context: Context, primitive: Int, scale: Float): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return false
        val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            context.getSystemService(VibratorManager::class.java)?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        } ?: return false
        if (!vibrator.areAllPrimitivesSupported(primitive)) return false
        val effect = VibrationEffect.startComposition().addPrimitive(primitive, scale).compose()
        // Marked as touch feedback, so the phone's own setting for that turns it down or off.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            vibrator.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_TOUCH))
        } else {
            @Suppress("DEPRECATION")
            vibrator.vibrate(effect, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION).build())
        }
        return true
    }
}
