package app.earmark.surround

import android.animation.TimeAnimator
import android.content.Context
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import com.facebook.react.uimanager.events.NativeGestureUtil
import com.facebook.react.uimanager.util.ReactFindViewUtil
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.sqrt

/**
 * A page that follows a finger pulling it down and goes back up by itself, all on Android's own thread. JavaScript is
 * busy for the first seconds after a book is opened, and a page moved from there stood still each time.
 *
 * JavaScript hears when a pull begins and how it ended, and closes the page when that says so; it then stays where it
 * was let go. The rules are those of `src/player/dismiss.ts`, which moves the page in a browser.
 */
class PullPage(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
    private val onPullStart by EventDispatcher<Map<String, Any>>()
    private val onPullEnd by EventDispatcher<Map<String, Any>>()

    /** `nativeID`s of the parts a pull may begin on; elsewhere are sliders, lists and buttons. */
    var zones: List<String> = emptyList()
    /** `nativeID` of the plain page behind this one, out of sight while this one is not in its place. */
    var behind: String? = null
    /** Let go this far down (in dp) or further, the page closes. */
    var closeAt = Double.MAX_VALUE

    private val density = resources.displayMetrics.density
    private var watching = false
    private var pulling = false
    private var closing = false
    private var downX = 0f
    private var downY = 0f
    private var grabbedAt = 0f
    private var speed: VelocityTracker? = null

    private val back = TimeAnimator()
    private var backFrom = 0f
    private var backSpeed = 0f

    init {
        // A spring that just doesn't bounce, going on at the finger's speed.
        back.setTimeListener { _, total, _ ->
            val t = total / 1000f
            val y = (backFrom + (backSpeed + STIFF * backFrom) * t) * exp(-STIFF * t)
            if (y < 0.5f || total > 2000) {
                back.cancel()
                moveTo(0f)
            } else moveTo(y)
        }
    }

    private fun moveTo(y: Float) {
        translationY = y
        val id = behind ?: return
        val page = (parent as? View)?.let { ReactFindViewUtil.findView(it, id) } ?: return
        page.visibility = if (y > 0f) View.INVISIBLE else View.VISIBLE
    }

    private fun inZone(ev: MotionEvent): Boolean {
        val at = IntArray(2)
        val me = IntArray(2)
        getLocationInWindow(me)
        return zones.any { id ->
            val v = ReactFindViewUtil.findView(this, id) ?: return@any false
            if (!v.isShown) return@any false
            v.getLocationInWindow(at)
            val x = ev.x + me[0] - at[0]
            val y = ev.y + me[1] - at[1]
            x >= 0 && y >= 0 && x <= v.width && y <= v.height
        }
    }

    private fun track(ev: MotionEvent) {
        // On the screen, not on this view: that one moves along with the finger.
        val copy = MotionEvent.obtain(ev)
        copy.setLocation(ev.rawX, ev.rawY)
        speed?.addMovement(copy)
        copy.recycle()
    }

    private fun begin(ev: MotionEvent) {
        watching = !closing && inZone(ev)
        pulling = false
        if (!watching) return
        downX = ev.rawX
        downY = ev.rawY
        back.cancel()
        speed?.recycle()
        speed = VelocityTracker.obtain()
        track(ev)
    }

    /** True once the finger is pulling. */
    private fun follow(ev: MotionEvent): Boolean {
        if (!watching) return false
        track(ev)
        if (!pulling) {
            val dx = ev.rawX - downX
            val dy = ev.rawY - downY
            if (dy <= 8 * density || dy <= abs(dx) * 1.5f) return false
            pulling = true
            grabbedAt = ev.rawY - translationY
            NativeGestureUtil.notifyNativeGestureStarted(this, ev) // what was under the finger is no longer pressed
            parent?.requestDisallowInterceptTouchEvent(true)
            onPullStart(emptyMap())
        }
        moveTo(maxOf(0f, ev.rawY - grabbedAt))
        return true
    }

    private fun end(ev: MotionEvent, letGo: Boolean) {
        if (!watching) return
        watching = false
        track(ev)
        speed?.computeCurrentVelocity(1000)
        val v = speed?.yVelocity ?: 0f
        speed?.recycle()
        speed = null
        val pulled = translationY / density
        if (pulling) {
            pulling = false
            NativeGestureUtil.notifyNativeGestureEnded(this, ev)
            closing = letGo && pulled >= closeAt && v > -500 * density
            onPullEnd(mapOf("pulled" to pulled.toDouble(), "close" to closing))
        }
        if (closing || translationY <= 0f) return
        backFrom = translationY
        backSpeed = v.coerceIn(-3000 * density, 3000 * density)
        back.start()
    }

    private fun handle(ev: MotionEvent): Boolean {
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> begin(ev)
            MotionEvent.ACTION_MOVE -> return follow(ev)
            MotionEvent.ACTION_UP -> end(ev, true)
            MotionEvent.ACTION_CANCEL -> end(ev, false)
            // The first finger is gone: the next one is somewhere else, and the page would jump there.
            MotionEvent.ACTION_POINTER_UP -> if (ev.actionIndex == 0) end(ev, true)
        }
        return false
    }

    override fun onInterceptTouchEvent(ev: MotionEvent): Boolean = handle(ev)

    override fun onTouchEvent(ev: MotionEvent): Boolean {
        // A first touch comes here after `onInterceptTouchEvent` has seen it, when nothing under the finger wanted it.
        if (ev.actionMasked != MotionEvent.ACTION_DOWN) handle(ev)
        return watching || pulling || ev.actionMasked != MotionEvent.ACTION_DOWN
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        back.cancel()
        watching = false
        pulling = false
        closing = false
        moveTo(0f)
    }

    private companion object {
        val STIFF = sqrt(260f)
    }
}
