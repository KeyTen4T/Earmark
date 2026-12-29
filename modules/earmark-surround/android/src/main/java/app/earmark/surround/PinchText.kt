package app.earmark.surround

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.os.SystemClock
import android.view.MotionEvent
import com.facebook.react.uimanager.events.NativeGestureUtil
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import kotlin.math.hypot

/**
 * Text that two fingers make larger or smaller. While they are down, what is inside is only drawn larger, which costs
 * nothing; JavaScript is told the new size as they lift, and sets the text again. A picture of what was there stays on
 * top until that has happened (`size` has changed), and then fades.
 */
class PinchText(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
    private val onPinchStart by EventDispatcher<Map<String, Any>>()
    private val onPinch by EventDispatcher<Map<String, Any>>()
    private val onPinchEnd by EventDispatcher<Map<String, Any>>()

    var enabledHere = true
    var least = 0.7
    var most = 2.0
    /** The size the text has now, 1 being its own. */
    var size = 1.0
        set(value) {
            if (field == value) return
            field = value
            if (held != null) fadeFrom = SystemClock.uptimeMillis() + 220
            zoom = 1f
            invalidate()
        }

    private var pinching = false
    private var span = 1f
    private var midX = 0f
    private var midY = 0f
    private var zoom = 1f
    private var told = 0

    private var held: Bitmap? = null
    private var fadeFrom = 0L
    private val ink = Paint(Paint.FILTER_BITMAP_FLAG)

    private fun gap(ev: MotionEvent) = hypot(ev.getX(1) - ev.getX(0), ev.getY(1) - ev.getY(0)).coerceAtLeast(1f)

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        if (!pinching) {
            if (!enabledHere || ev.actionMasked != MotionEvent.ACTION_POINTER_DOWN || ev.pointerCount != 2) return super.dispatchTouchEvent(ev)
            // Whatever the first finger had begun is over.
            val stop = MotionEvent.obtain(ev)
            stop.action = MotionEvent.ACTION_CANCEL
            super.dispatchTouchEvent(stop)
            stop.recycle()
            NativeGestureUtil.notifyNativeGestureStarted(this, ev)
            parent?.requestDisallowInterceptTouchEvent(true)
            pinching = true
            held = null
            span = gap(ev)
            midX = (ev.getX(0) + ev.getX(1)) / 2
            midY = (ev.getY(0) + ev.getY(1)) / 2
            zoom = 1f
            told = 0
            onPinchStart(emptyMap())
            return true
        }
        when (ev.actionMasked) {
            MotionEvent.ACTION_MOVE -> if (ev.pointerCount >= 2 && span > 0) {
                zoom = (gap(ev) / span).toDouble().coerceIn(least / size, most / size).toFloat()
                val percent = Math.round(zoom * size * 20).toInt() * 5
                if (percent != told) { told = percent; onPinch(mapOf("size" to percent / 100.0)) }
                invalidate()
            }
            MotionEvent.ACTION_POINTER_UP -> if (ev.pointerCount == 2) finish(ev, true)
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                finish(ev, ev.actionMasked == MotionEvent.ACTION_UP)
                pinching = false
                NativeGestureUtil.notifyNativeGestureEnded(this, ev)
            }
        }
        return true
    }

    /** The first of the two fingers lifts; the other one no longer does anything. */
    private fun finish(ev: MotionEvent, keep: Boolean) {
        if (span <= 0) return
        span = 0f
        val to = Math.round(zoom * size * 20) / 20.0
        val changes = keep && kotlin.math.abs(to - size) > 0.001
        if (changes) {
            try {
                held = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).also { super.draw(Canvas(it)) }
                fadeFrom = SystemClock.uptimeMillis() + 1500 // should JavaScript never answer
            } catch (_: Throwable) { held = null } // no memory, or a picture that can't be drawn: the text just changes
        }
        zoom = 1f
        invalidate()
        onPinchEnd(mapOf("size" to (if (changes) to else size)))
    }

    override fun dispatchDraw(canvas: Canvas) {
        if (zoom != 1f) {
            canvas.save()
            canvas.clipRect(0, 0, width, height)
            canvas.scale(zoom, zoom, midX, midY)
            super.dispatchDraw(canvas)
            canvas.restore()
        } else {
            val old = held
            val late = SystemClock.uptimeMillis() - fadeFrom
            if (old == null || late > FADE) {
                held = null
                super.dispatchDraw(canvas)
                return
            }
            // Text on see-through ground: the old goes as the new comes.
            val share = (late.coerceAtLeast(0) / FADE.toFloat())
            if (share > 0) {
                canvas.saveLayerAlpha(0f, 0f, width.toFloat(), height.toFloat(), (255 * share).toInt())
                super.dispatchDraw(canvas)
                canvas.restore()
            }
            ink.alpha = (255 * (1 - share)).toInt()
            canvas.drawBitmap(old, 0f, 0f, ink)
            postInvalidateOnAnimation()
        }
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        held = null
        pinching = false
        zoom = 1f
    }

    private companion object { const val FADE = 170L }
}
