package app.earmark.surround

import android.animation.TimeAnimator
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Shader
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import com.facebook.react.uimanager.events.NativeGestureUtil
import com.facebook.react.uimanager.util.ReactFindViewUtil
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

/**
 * The open pages of the read-along's Book style, whose leaves bend like paper and follow the finger without JavaScript.
 *
 * Each child is one opening of the book, two pages side by side, found by its `nativeID`; only the open one is
 * drawn. JavaScript names the open one (`page`) and those before and after it. When `page` changes, the leaf between the
 * two turns the way `dir` says; when a finger turns one, `onFlip` tells JavaScript as it lets go, and the leaf
 * lands meanwhile.
 *
 * On a phone (`folded`) there is room for one page only, so the book lies partly off the screen: `side` says which page
 * is in sight. Between the two pages of an opening the whole book glides across; while a leaf turns it glides back, so
 * that the eye stays with the leaf until it lies on the left.
 *
 * The turning leaf is a picture of the page, taken once and drawn as a mesh rolled round a cylinder that travels to the
 * spine. `u` is how far it has come: 0 flat on the right, 1 flat on the left. It keeps its own time, as Android's
 * animation settings would halve or skip an ordinary animator's.
 */
class PageCurl(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
    private val onGrab by EventDispatcher<Map<String, Any>>()
    private val onFlip by EventDispatcher<Map<String, Any>>()
    private val onDrop by EventDispatcher<Map<String, Any>>()
    private val onTurned by EventDispatcher<Map<String, Any>>()

    var page: String? = null
    var before: String? = null
    var after: String? = null
    /** 1 when `page` is further on in the book than the one before it was, -1 when it is further back, 0 to just show it. */
    var dir = 0
    /** Only one of the two pages is in sight: `side`, 0 for the left one and 1 for the right one. */
    var folded = false
    var side = 0
    /** There is something on the right-hand page to go to. */
    var right = true
    /** Turning is possible: the book is open. */
    var turns = true
    init {
        clipChildren = false
        clipToPadding = false
    }

    private val density = resources.displayMetrics.density

    // ---- What is on show.
    private var shown: String? = null
    /** The openings on either side of the turning leaf; null while none turns. */
    private var early: String? = null
    private var late: String? = null
    private var u = 0f
    /** The page in sight, and how far the book has glided: 0 with the left page in sight, 1 with the right one. */
    private var facing = 0
    private var glide = 0f
        set(value) { field = value; translationX = if (folded) -value * leafW else 0f }
    private var glideFrom = 0f
    private var staleSide = -1
    /** What `page` was when a finger turned a leaf: JavaScript may still say so for a moment. */
    private var stale: String? = null
    private var staleAt = 0L

    private fun child(id: String?): View? = if (id == null) null else ReactFindViewUtil.findView(this, id)?.takeIf { it.parent === this }

    /** The pages may arrive after the names that ask for them. */
    override fun onViewAdded(child: View?) {
        super.onViewAdded(child)
        sync()
    }

    /** Called after JavaScript's changes have been laid out. */
    fun sync(): Boolean = post {
        val want = page ?: return@post
        if (dragging) return@post
        val waiting = System.currentTimeMillis() - staleAt < 1500
        if (stale != null && want == stale && waiting) return@post
        stale = null
        val now = shown
        if (now == want) {
            if (staleSide >= 0 && side == staleSide && waiting) return@post invalidate()
            staleSide = -1
            if (!folded || !turns) face(side)
            else if (side != facing) {
                facing = side
                if (early == null) run(0f, 0f, true) // a leaf on its way takes the book along by itself
            } else if (early == null && !clock.isRunning) glide = side.toFloat() // another width
            return@post invalidate()
        }
        if (child(want) == null) return@post invalidate()
        staleSide = -1
        if (now == null || dir == 0 || child(now) == null || width == 0) {
            stop()
            shown = want
            face(side)
            invalidate()
            return@post
        }
        stop()
        shown = want
        facing = side
        grip = if (dir > 0) 0.82f else 0.7f
        flipped = false
        lift = 0f
        if (!pick(if (dir > 0) now else want, if (dir > 0) want else now)) { face(side); invalidate(); return@post }
        u = if (dir > 0) 0f else 1f
        run(if (dir > 0) 1f else 0f, 0f, true)
    }

    private fun face(to: Int) {
        facing = to
        glide = to.toFloat()
    }

    // ---- The leaf's pictures.
    private var front: Bitmap? = null
    private var back: Bitmap? = null
    private val spine get() = width / 2
    private val leafW get() = width - spine

    private fun sheet(old: Bitmap?, w: Int, h: Int): Bitmap =
        if (old != null && old.width == w && old.height == h) old.apply { eraseColor(0) } else Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)

    /** Takes the pictures for the leaf between two openings. False when one isn't there. */
    private fun pick(e: String, l: String): Boolean {
        val a = child(e) ?: return false
        val b = child(l) ?: return false
        val w = leafW
        val h = height
        if (w <= 0 || h <= 0) return false
        try {
            val f = sheet(front, w, h).also { front = it }
            Canvas(f).apply {
                if (flipped) scale(1f, -1f, 0f, h / 2f)
                translate(-spine.toFloat(), 0f)
                a.draw(this)
            }
            val r = sheet(back, w, h).also { back = it }
            Canvas(r).apply {
                if (flipped) scale(1f, -1f, 0f, h / 2f)
                clipRect(0, 0, w, h)
                scale(-1f, 1f, w / 2f, 0f) // the left page, as seen through the leaf
                b.draw(this)
            }
        } catch (_: Throwable) { return false } // no memory, or a picture that can't be drawn: the page just changes
        early = e
        late = l
        return true
    }

    // ---- Movement.
    private var from = 0f
    private var goal = 0f
    private var speed = 0f
    private var eased = false
    private val clock: TimeAnimator = TimeAnimator().apply {
        setTimeListener { _, total, _ ->
            val t = total / 1000f
            if (early == null) { // from one page to the other
                val p = min(1f, t / (if (eased) GLIDE_S else GLIDE_S * 0.6f))
                glide = glideFrom + (facing - glideFrom) * (if (eased) smooth(p) else 1 - (1 - p).pow(3))
                if (p >= 1f) { stop(); sync() }
                return@setTimeListener
            }
            if (eased) {
                val p = min(1f, t / TURN_S)
                u = from + (goal - from) * (if (p < 0.5f) (2 * p).pow(2.4f) / 2 else 1 - (2 - 2 * p).pow(2.4f) / 2)
                if (p >= 1f) return@setTimeListener land()
            } else {
                val x = (from - goal + (speed + STIFF * (from - goal)) * t) * exp(-STIFF * t)
                u = (goal + x).coerceIn(0f, 1f)
                if (abs(x) < 0.003f || total > 1500) return@setTimeListener land()
            }
            if (folded) glide = glideFrom + (facing - glideFrom) * (if (goal == from) 1f else smooth((u - from) / (goal - from)))
            invalidate()
        }
    }

    private fun run(to: Float, v: Float, ease: Boolean) {
        from = u
        glideFrom = glide
        goal = to
        speed = v
        eased = ease
        clock.cancel()
        clock.start()
        invalidate()
    }

    private fun land() {
        stop()
        face(facing)
        invalidate()
        onTurned(mapOf("page" to (shown ?: "")))
        sync()
    }

    /** A leaf on its way is as good as turned. */
    private fun stop() {
        clock.cancel()
        early = null
        late = null
    }

    // ---- The finger.
    private var watching = false
    private var dragging = false
    private var forward = true
    private var gliding = false // it is the whole book that follows the finger, to its other page
    private var downX = 0f
    private var downY = 0f
    private var startX = 0f
    private var held = 1f // how far from the spine the finger took the leaf, 1 being its edge
    private var grip = 0.8f // where along the height the leaf is held, from the top (or the bottom, when flipped)
    private var flipped = false // held above the middle: everything is worked out upside down
    private var lift = 0f // how far the finger has gone up from there, as a share of the height
    private var velocity: VelocityTracker? = null

    /** How large the book is drawn, as its parents scale it: a finger moves in the screen's own measure. */
    private fun scaled(): Float {
        var s = 1f
        var v: View? = this
        while (v != null) { s *= v.scaleX; v = v.parent as? View }
        return max(0.2f, s)
    }

    private fun track(ev: MotionEvent) {
        val copy = MotionEvent.obtain(ev)
        copy.setLocation(ev.rawX, ev.rawY)
        velocity?.addMovement(copy)
        copy.recycle()
    }

    private fun follow(ev: MotionEvent): Boolean {
        if (!watching) return false
        track(ev)
        val dx = ev.rawX - downX
        val dy = ev.rawY - downY
        val zoom = scaled()
        if (!dragging) {
            if (abs(dx) <= 8 * density || abs(dx) <= abs(dy) * 1.3f) return false
            if (early != null) { stop(); face(facing); onTurned(mapOf("page" to (shown ?: ""))) }
            forward = dx < 0
            val now = shown ?: return false
            gliding = folded && facing == (if (forward) 0 else 1)
            if (gliding) {
                if (page != now || (forward && !right)) return false
                clock.cancel()
                dragging = true
                startX = downX + (if (forward) -8 else 8) * density
                glideFrom = glide
                NativeGestureUtil.notifyNativeGestureStarted(this, ev)
                parent?.requestDisallowInterceptTouchEvent(true)
                onGrab(emptyMap())
                return true
            }
            val to = (if (forward) after else before) ?: return false
            // Still the old neighbours, just after another turn: this finger waits for the new ones.
            if (page != now || child(to) == null) return false
            stop()
            face(facing)
            val y = (ev.y / height).coerceIn(0f, 1f)
            flipped = y < 0.42f
            grip = max(0.55f, if (flipped) 1 - y else y)
            lift = 0f
            if (!pick(if (forward) now else to, if (forward) to else now)) return false
            dragging = true
            startX = downX + (if (forward) -8 else 8) * density
            held = ((ev.x - spine) + (downX - ev.rawX) / zoom) / leafW
            u = if (forward) 0f else 1f
            NativeGestureUtil.notifyNativeGestureStarted(this, ev) // what was under the finger is no longer pressed
            parent?.requestDisallowInterceptTouchEvent(true)
            onGrab(emptyMap())
        }
        val moved = (ev.rawX - startX) / zoom / leafW
        if (gliding) { glide = (glideFrom - moved).coerceIn(0f, 1f); return true }
        u = if (forward) {
            // A leaf taken by its edge stays under the finger; one taken further in still gets half way.
            val gain = (1f / max(0.35f, held)).coerceIn(1f, 2.2f)
            -moved * gain / 2
        } else 1 - moved * 0.5f
        u = u.coerceIn(0f, 1f)
        lift = ((ev.rawY - downY) / zoom / height) * (if (flipped) 1 else -1)
        invalidate()
        return true
    }

    private fun end(ev: MotionEvent, letGo: Boolean) {
        if (!watching) return
        watching = false
        track(ev)
        velocity?.computeCurrentVelocity(1000)
        val v = (velocity?.xVelocity ?: 0f)
        velocity?.recycle()
        velocity = null
        if (!dragging) return
        dragging = false
        NativeGestureUtil.notifyNativeGestureEnded(this, ev)
        val done = if (gliding) abs(glide - facing) else if (forward) u else 1 - u
        val way = if (forward) -v else v
        val turned = letGo && (way > 350 * density || (way >= 0 && ev.eventTime - ev.downTime < 300) || (done > 0.22f && way > -250 * density))
        if (gliding) {
            if (turned) {
                staleSide = side
                staleAt = System.currentTimeMillis()
                facing = 1 - facing
                onFlip(mapOf("on" to forward))
            } else onDrop(emptyMap())
            return run(0f, 0f, false)
        }
        if (turned) {
            facing = if (!folded) 0 else if (forward) 0 else 1
            staleSide = side
            stale = page
            staleAt = System.currentTimeMillis()
            shown = if (forward) late else early
            onFlip(mapOf("on" to forward))
        } else onDrop(emptyMap())
        val perSecond = (-v / leafW / 2).coerceIn(-4f, 4f)
        run(if (turned == forward) 1f else 0f, perSecond, false)
    }

    private fun handle(ev: MotionEvent): Boolean {
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                watching = turns
                dragging = false
                downX = ev.rawX
                downY = ev.rawY
                velocity?.recycle()
                velocity = VelocityTracker.obtain()
                track(ev)
            }
            MotionEvent.ACTION_MOVE -> return follow(ev)
            MotionEvent.ACTION_UP -> end(ev, true)
            MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_POINTER_DOWN -> end(ev, false)
        }
        return false
    }

    override fun onInterceptTouchEvent(ev: MotionEvent): Boolean = handle(ev)

    override fun onTouchEvent(ev: MotionEvent): Boolean {
        // A first touch comes here after `onInterceptTouchEvent` has seen it, when nothing under the finger wanted it.
        if (ev.actionMasked != MotionEvent.ACTION_DOWN) handle(ev)
        return turns
    }

    // ---- Drawing.
    private val verts = FloatArray((COLS + 1) * (ROWS + 1) * 2)
    private val frontShade = IntArray((COLS + 1) * (ROWS + 1))
    private val backShade = IntArray((COLS + 1) * (ROWS + 1))
    private val ink = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
    private val shadow = Paint()
    private val spot = FloatArray(4) // where a point of the leaf is: x, y, how far round the cylinder, and its height

    private var axisX = 0f
    private var axisY = 0f
    private var radius = 1f
    private var turnC = 1f
    private var turnS = 0f

    /** Sets the cylinder for the leaf being `u` of the way over. */
    private fun shape() {
        val w = leafW.toFloat()
        val h = height.toFloat()
        val left = 1 - u
        radius = min(w * 0.17f * sin(PI.toFloat() * u.coerceIn(0f, 1f)).coerceAtLeast(0f).pow(0.55f), 2 * w * left / PI.toFloat())
        radius = max(0.5f, radius)
        axisX = max(0f, w * left - radius * PI.toFloat() / 2)
        axisY = h * grip
        val ease = smooth(u / 0.22f) * smooth(left / 0.4f)
        val tilt = (0.15f + lift * 0.55f).coerceIn(0.03f, 0.42f) * ease
        val most = atan(axisX * 0.9f / max(1f, h - axisY)) // further, and the leaf would come off the spine
        val a = min(tilt, most)
        turnC = cos(a)
        turnS = sin(a)
    }

    private fun place(x: Float, y: Float) {
        val d = (x - axisX) * turnC + (y - axisY) * turnS
        var px = x
        var py = y
        var phi = 0f
        var z = 0f
        if (d > 0) {
            phi = d / radius
            val nd: Float
            if (phi < PI.toFloat()) {
                nd = radius * sin(phi)
                z = radius * (1 - cos(phi))
            } else {
                phi = PI.toFloat()
                nd = radius * PI.toFloat() - d
                z = 2 * radius
            }
            px += (nd - d) * turnC
            py += (nd - d) * turnS
            // Nearer the eye, so larger.
            val near = 4.5f * leafW
            val k = near / (near - z)
            val cx = 0f
            val cy = height / 2f
            px = cx + (px - cx) * k
            py = cy + (py - cy) * k
        }
        spot[0] = px
        spot[1] = py
        spot[2] = phi
        spot[3] = z
    }

    private fun grey(b: Float, alpha: Float): Int {
        val g = (255 * b.coerceIn(0f, 1f)).toInt()
        return Color.argb((255 * alpha).toInt(), g, g, g)
    }

    private fun drawLeaf(canvas: Canvas) {
        val f = front ?: return
        val r = back ?: return
        val w = leafW.toFloat()
        val h = height.toFloat()
        shape()
        val strength = smooth(radius / (w * 0.1f))
        canvas.save()
        canvas.translate(spine.toFloat(), 0f)
        if (flipped) canvas.scale(1f, -1f, 0f, h / 2)

        // The shadow on the page that comes free under the leaf.
        canvas.save()
        canvas.clipRect(0f, 0f, w, h)
        canvas.translate(axisX, axisY)
        canvas.rotate(Math.toDegrees(atan2(turnS, turnC).toDouble()).toFloat())
        val reach = radius * 1.9f + 6 * density
        shadow.shader = LinearGradient(radius * 0.4f, 0f, reach, 0f,
            intArrayOf(Color.argb((125 * strength).toInt(), 0, 0, 0), Color.argb((45 * strength).toInt(), 0, 0, 0), 0), floatArrayOf(0f, 0.45f, 1f), Shader.TileMode.CLAMP)
        canvas.drawRect(0f, -2 * h, reach, 2 * h, shadow)
        canvas.restore()

        val half = PI.toFloat() / 2
        var i = 0
        for (row in 0..ROWS) for (col in 0..COLS) {
            place(w * col / COLS, h * row / ROWS)
            verts[2 * i] = spot[0]
            verts[2 * i + 1] = spot[1]
            val bend = sin(spot[2]).coerceIn(0f, 1f).pow(1.4f)
            frontShade[i] = grey(1 - 0.42f * bend, if (spot[2] < half + 0.35f) 1f else 0f)
            backShade[i] = grey(1 - 0.46f * bend, if (spot[2] >= half) 1f else 0f)
            i++
        }
        canvas.drawBitmapMesh(f, COLS, ROWS, verts, 0, frontShade, 0, ink)

        // The shadow of the leaf's own edge, on what it has come to lie over.
        place(w, 0f)
        val x0 = spot[0]
        val y0 = spot[1]
        val over0 = spot[2]
        place(w, h)
        val x1 = spot[0]
        val y1 = spot[1]
        val hang = smooth((max(over0, spot[2]) - half) / half) * strength
        if (hang > 0.01f) {
            canvas.save()
            canvas.clipRect(-spine.toFloat(), 0f, w, h)
            canvas.translate(x0, y0)
            canvas.rotate(Math.toDegrees(atan2(y1 - y0, x1 - x0).toDouble()).toFloat() - 90)
            val wide = radius * 0.7f + 5 * density
            shadow.shader = LinearGradient(0f, 0f, -wide, 0f, Color.argb((90 * hang).toInt(), 0, 0, 0), 0, Shader.TileMode.CLAMP)
            canvas.drawRect(-wide, 0f, radius * 0.5f, hypot(x1 - x0, y1 - y0), shadow)
            canvas.restore()
        }

        canvas.drawBitmapMesh(r, COLS, ROWS, verts, 0, backShade, 0, ink)
        canvas.restore()
    }

    override fun dispatchDraw(canvas: Canvas) {
        val time = drawingTime
        val e = child(early)
        val l = child(late)
        if (early == null || late == null || l == null) {
            child(shown)?.let { drawChild(canvas, it, time) }
            return
        }
        val out = (24 * density).toInt() // the edges of the pages below show outside the open ones
        canvas.save()
        canvas.clipRect(-out, -out, spine, height + out)
        if (e != null) drawChild(canvas, e, time)
        canvas.restore()
        canvas.save()
        canvas.clipRect(spine, -out, width + out, height + out)
        drawChild(canvas, l, time)
        canvas.restore()
        drawLeaf(canvas)
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        stop()
        watching = false
        dragging = false
        front = null
        back = null
    }

    private companion object {
        const val COLS = 56
        const val ROWS = 24
        const val TURN_S = 0.8f
        const val GLIDE_S = 0.64f
        const val STIFF = 11.25f
        fun smooth(x: Float): Float { val t = x.coerceIn(0f, 1f); return t * t * (3 - 2 * t) }
    }
}
