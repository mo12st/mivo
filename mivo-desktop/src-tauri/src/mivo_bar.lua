-- Mivo's own control bar, drawn over the native mpv picture.
--
-- The app loads this script with --osc=no (mpv_window.rs), so this is the
-- only chrome over the video: it runs inside mpv, draws through mpv's own
-- OSD overlay, and needs no second window and no compositing trick.
--
-- Every control here acts on mpv: play/pause, -10s/+10s, mute, subtitles,
-- fullscreen, and the progress bar seeks. The quality chip is a label that
-- shows the real decoded height, not a button.
--
-- Proof hook: when MIVO_BAR_PROOF_SHOT is set, the bar stays visible and,
-- once the file is loaded, the script saves the mpv window (picture + this
-- bar) to that path and writes a JSON report beside it. Without that
-- variable none of the proof code runs.

local mp = require "mp"

local OSD_Z = 1000
local HIDE_AFTER = 3.0

-- Mivo palette, as ASS colours (&HAABBGGRR).
local RED = "&H005244F0" -- #F04452
local WHITE = "&H00FFFFFF"
local DISCBG = "&H6B0F0C0C" -- rgba(12,12,15,.58): the play disc, frosted dark
local DISCBD = "&HC2FFFFFF" -- rgba(255,255,255,.24)
local IVORY = "&H00EEEEF2" -- #F2EEEE
local GRAPHITE = "&H00202024" -- #202024
local OBSIDIAN = "&H00101012" -- #101012
local BLACK = "&H00000000"
local OPAQUE = 0x00

local state = {
    w = 0,
    h = 0,
    duration = 0,
    time = 0,
    pause = false,
    volume = 100,
    mute = false,
    subs = false,
    vheight = 0,
    visible = false,
    hide_at = 0,
    hover = nil,
    held = nil,
    in_bar = false,
}

local osd = mp.create_osd_overlay("ass-events")

-- ---------------------------------------------------------------- helpers

local function round(v)
    return math.floor(v + 0.5)
end

local function fmt_time(t)
    if type(t) ~= "number" or t ~= t or t < 0 then
        t = 0
    end
    t = math.floor(t + 0.5)
    local h = math.floor(t / 3600)
    local m = math.floor((t % 3600) / 60)
    local s = t % 60
    if h > 0 then
        return string.format("%d:%02d:%02d", h, m, s)
    end
    return string.format("%d:%02d", m, s)
end

local function esc(s)
    s = tostring(s)
    s = s:gsub("\\", "\\\\")
    s = s:gsub("{", "\\{")
    s = s:gsub("}", "\\}")
    s = s:gsub("\n", " ")
    return s
end

-- A filled shape. Coordinates in the path are absolute OSD pixels.
local function fill(color, alpha, path)
    return string.format(
        "{\\an7\\pos(0,0)\\p1\\bord0\\shad0\\1c%s\\1a&H%02X&}%s{\\p0}",
        color, alpha, path)
end

-- Same, softened: used for the scrim bands so their seams do not read as
-- stripes over a bright frame.
local function fill_blur(color, alpha, path, blur)
    return string.format(
        "{\\an7\\pos(0,0)\\p1\\bord0\\shad0\\blur%d\\1c%s\\1a&H%02X&}%s{\\p0}",
        blur, color, alpha, path)
end

-- A stroked shape (no fill).
local function stroke(color, alpha, width, path)
    return string.format(
        "{\\an7\\pos(0,0)\\p1\\bord%d\\shad0\\1a&HFF&\\3c%s\\3a&H%02X&}%s{\\p0}",
        width, color, alpha, path)
end

local function label(x, y, size, color, alpha, bold, text)
    return string.format(
        "{\\an7\\pos(%d,%d)\\p0\\bord0\\shad0\\fnSegoe UI\\fs%d\\b%d\\1c%s\\1a&H%02X&}%s",
        round(x), round(y), round(size), bold, color, alpha, esc(text))
end

-- Centred text: x,y is the middle of the text, which is what a chip label
-- wants (the box it sits in was placed first).
local function label_mid(x, y, size, color, alpha, bold, text)
    return string.format(
        "{\\an5\\pos(%d,%d)\\p0\\bord0\\shad0\\fnSegoe UI\\fs%d\\b%d\\1c%s\\1a&H%02X&}%s",
        round(x), round(y), round(size), bold, color, alpha, esc(text))
end

local function rect_path(x, y, w, h)
    if w <= 0 or h <= 0 then
        return ""
    end
    return string.format("m %.1f %.1f l %.1f %.1f l %.1f %.1f l %.1f %.1f",
        x, y, x + w, y, x + w, y + h, x, y + h)
end

local function rr_path(x, y, w, h, r)
    if w <= 0 or h <= 0 then
        return ""
    end
    if r <= 0 then
        return rect_path(x, y, w, h)
    end
    if r > w / 2 then
        r = w / 2
    end
    if r > h / 2 then
        r = h / 2
    end
    local k = r * 0.5523
    local p = {}
    local function add(s)
        p[#p + 1] = s
    end
    add(string.format("m %.1f %.1f", x + r, y))
    add(string.format("l %.1f %.1f", x + w - r, y))
    add(string.format("b %.1f %.1f %.1f %.1f %.1f %.1f",
        x + w - r + k, y, x + w, y + r - k, x + w, y + r))
    add(string.format("l %.1f %.1f", x + w, y + h - r))
    add(string.format("b %.1f %.1f %.1f %.1f %.1f %.1f",
        x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h))
    add(string.format("l %.1f %.1f", x + r, y + h))
    add(string.format("b %.1f %.1f %.1f %.1f %.1f %.1f",
        x + r - k, y + h, x, y + h - r + k, x, y + h - r))
    add(string.format("l %.1f %.1f", x, y + r))
    add(string.format("b %.1f %.1f %.1f %.1f %.1f %.1f",
        x, y + r - k, x + r - k, y, x + r, y))
    return table.concat(p, " ")
end

local function circle_path(cx, cy, r)
    if r <= 0 then
        return ""
    end
    local k = r * 0.5523
    return string.format(
        "m %.1f %.1f b %.1f %.1f %.1f %.1f %.1f %.1f b %.1f %.1f %.1f %.1f %.1f %.1f"
            .. " b %.1f %.1f %.1f %.1f %.1f %.1f b %.1f %.1f %.1f %.1f %.1f %.1f",
        cx + r, cy,
        cx + r, cy + k, cx + k, cy + r, cx, cy + r,
        cx - k, cy + r, cx - r, cy + k, cx - r, cy,
        cx - r, cy - k, cx - k, cy - r, cx, cy - r,
        cx + k, cy - r, cx + r, cy - k, cx + r, cy)
end

local function poly_path(points)
    local p = {}
    for i, pt in ipairs(points) do
        p[#p + 1] = string.format("%s %.1f %.1f", i == 1 and "m" or "l", pt[1], pt[2])
    end
    return table.concat(p, " ")
end

-- ----------------------------------------------------------------- layout

-- One place computes the geometry: the drawing and the hit tests read the
-- same numbers, so a control can never be painted somewhere it cannot be
-- clicked.
local function layout()
    local w, h = state.w, state.h
    local bar_h = math.max(58, math.min(104, math.floor(h * 0.12)))
    local pad = math.max(18, math.floor(w * 0.025))
    local top = h - bar_h
    local prog_y = top + math.floor(bar_h * 0.26)
    local row_y = top + math.floor(bar_h * 0.64)
    local r = math.max(12, math.min(20, math.floor(bar_h * 0.21)))
    local L = {
        w = w, h = h, bar_h = bar_h, pad = pad, top = top,
        prog_y = prog_y, row_y = row_y, r = r,
    }
    local x = pad + math.floor(bar_h * 0.26)
    L.play = { cx = x, cy = row_y, r = math.max(r, math.floor(bar_h * 0.26)) }
    x = x + r + math.floor(r * 2.1)
    L.back = { cx = x, cy = row_y, r = math.floor(r * 0.8) }
    x = x + math.floor(r * 2.4)
    L.fwd = { cx = x, cy = row_y, r = math.floor(r * 0.8) }
    x = x + math.floor(r * 2.4)
    L.vol = { cx = x, cy = row_y, r = math.floor(r * 0.8) }
    L.time_x = x + math.floor(r * 1.6)
    L.time_y = row_y - math.floor(r * 0.6)
    local rx = w - pad
    L.fs = { cx = rx - r, cy = row_y, r = math.floor(r * 0.8) }
    rx = rx - math.floor(r * 2.0) - 18
    L.cc = { cx = rx - 17, cy = row_y, w = 34, h = 22 }
    rx = rx - 34 - 18
    L.qual = { cx = rx - 28, cy = row_y, w = 56, h = 22 }
    L.track = { x0 = pad, x1 = w - pad, y = prog_y }
    return L
end

local function progress(L)
    if state.duration and state.duration > 0 then
        local p = state.time / state.duration
        if p < 0 then
            p = 0
        end
        if p > 1 then
            p = 1
        end
        return p
    end
    return 0
end

-- --------------------------------------------------------------- drawing

local function draw_bar()
    local L = layout()
    local out = {}

    -- Bottom scrim: three overlapping soft panels instead of a stack of
    -- hard bands, so the bar reads over a bright frame without stripes.
    local scrim_top = math.max(0, L.top - math.floor(L.bar_h * 0.30))
    out[#out + 1] = fill_blur(BLACK, 0x38,
        rect_path(0, scrim_top, L.w, L.h - scrim_top), 22)
    out[#out + 1] = fill_blur(BLACK, 0x50,
        rect_path(0, L.top, L.w, L.h - L.top), 14)
    out[#out + 1] = fill_blur(BLACK, 0x40,
        rect_path(0, L.row_y - math.floor(L.bar_h * 0.34), L.w,
            L.h - L.row_y + math.floor(L.bar_h * 0.34)), 8)

    -- Progress track, played part, knob.
    local tw = L.track.x1 - L.track.x0
    local p = progress(L)
    out[#out + 1] = fill(IVORY, 0x88, rr_path(L.track.x0, L.track.y - 2, tw, 4, 2))
    if p > 0 then
        out[#out + 1] = fill(RED, OPAQUE,
            rr_path(L.track.x0, L.track.y - 2, math.max(4, tw * p), 4, 2))
    end
    local knob_r = (state.held == "track" or state.hover == "track") and 8 or 6
    out[#out + 1] = fill(RED, OPAQUE,
        circle_path(L.track.x0 + tw * p, L.track.y, knob_r))

    -- Play / pause, on a red disc: the app's primary action.
    local hover = function(id)
        return state.hover == id or state.held == id
    end
    -- The transport is dark frosted with a white glyph. Red is state, not a
    -- button: it stays on the progress fill and the active subtitle track.
    out[#out + 1] = fill(DISCBG, OPAQUE, circle_path(L.play.cx, L.play.cy, L.play.r))
    out[#out + 1] = stroke(DISCBD, OPAQUE, 1, circle_path(L.play.cx, L.play.cy, L.play.r))
    if state.pause then
        local s = L.play.r * 0.56
        out[#out + 1] = fill(WHITE, OPAQUE, poly_path({
            { L.play.cx - s * 0.42, L.play.cy - s },
            { L.play.cx + s * 0.72, L.play.cy },
            { L.play.cx - s * 0.42, L.play.cy + s },
        }))
    else
        local bw = math.max(3, math.floor(L.play.r * 0.20))
        local bh = math.floor(L.play.r * 0.88)
        out[#out + 1] = fill(WHITE, OPAQUE,
            rect_path(L.play.cx - bw * 1.9, L.play.cy - bh / 2, bw, bh))
        out[#out + 1] = fill(WHITE, OPAQUE,
            rect_path(L.play.cx + bw * 0.9, L.play.cy - bh / 2, bw, bh))
    end

    -- -10s / +10s: two chevrons each, the seek steps the app uses.
    local function chevrons(c, dir, alpha)
        local s = c.r * 0.52
        local gap = c.r * 0.62
        for i = -1, 1, 2 do
            local cx = c.cx + i * gap
            out[#out + 1] = fill(IVORY, alpha, poly_path({
                { cx - dir * s * 0.35, c.cy - s },
                { cx + dir * s * 0.45, c.cy },
                { cx - dir * s * 0.35, c.cy + s },
            }))
        end
    end
    chevrons(L.back, -1, hover("back") and OPAQUE or 0x33)
    chevrons(L.fwd, 1, hover("fwd") and OPAQUE or 0x33)

    -- Volume: speaker, with a red slash when muted.
    local vc = L.vol
    local vs = vc.r
    local vol_alpha = hover("vol") and OPAQUE or 0x33
    out[#out + 1] = fill(IVORY, vol_alpha, poly_path({
        { vc.cx - vs * 0.95, vc.cy - vs * 0.32 },
        { vc.cx - vs * 0.45, vc.cy - vs * 0.32 },
        { vc.cx + vs * 0.05, vc.cy - vs * 0.85 },
        { vc.cx + vs * 0.05, vc.cy + vs * 0.85 },
        { vc.cx - vs * 0.45, vc.cy + vs * 0.32 },
        { vc.cx - vs * 0.95, vc.cy + vs * 0.32 },
    }))
    if state.mute or state.volume <= 0 then
        out[#out + 1] = fill(RED, OPAQUE, poly_path({
            { vc.cx + vs * 0.05, vc.cy - vs * 0.95 },
            { vc.cx + vs * 0.30, vc.cy - vs * 0.95 },
            { vc.cx + vs * 1.25, vc.cy + vs * 0.85 },
            { vc.cx + vs * 1.00, vc.cy + vs * 0.85 },
        }))
    end

    -- Clock.
    local clock = fmt_time(state.time) .. "  /  " .. fmt_time(state.duration)
    out[#out + 1] = label(L.time_x, L.time_y, math.floor(L.bar_h * 0.19),
        IVORY, 0x22, 0, clock)

    -- Subtitles toggle: a chip that is outlined when subtitles are off and
    -- filled with red when they are on.
    local cc_on = state.subs
    local cc_alpha = hover("cc") and OPAQUE or 0x33
    if cc_on then
        out[#out + 1] = fill(RED, 0x22,
            rr_path(L.cc.cx - L.cc.w / 2, L.cc.cy - L.cc.h / 2, L.cc.w, L.cc.h, 5))
        out[#out + 1] = label_mid(L.cc.cx, L.cc.cy, 13, IVORY, OPAQUE, 1, "CC")
    else
        out[#out + 1] = stroke(IVORY, cc_alpha, 2,
            rr_path(L.cc.cx - L.cc.w / 2, L.cc.cy - L.cc.h / 2, L.cc.w, L.cc.h, 5))
        out[#out + 1] = label_mid(L.cc.cx, L.cc.cy, 13, IVORY, cc_alpha, 1, "CC")
    end

    -- Quality: a label of what is actually decoding, never a button.
    if state.vheight and state.vheight > 0 then
        out[#out + 1] = fill(GRAPHITE, 0x40,
            rr_path(L.qual.cx - L.qual.w / 2, L.qual.cy - L.qual.h / 2,
                L.qual.w, L.qual.h, 5))
        out[#out + 1] = label_mid(L.qual.cx, L.qual.cy, 13, IVORY, 0x22, 1,
            state.vheight .. "p")
    end

    -- Fullscreen: four corner brackets, two bars each.
    local fs = L.fs
    local f = fs.r * 0.95
    local a = hover("fs") and OPAQUE or 0x33
    local arm = f * 0.62
    local th = 2
    local corners = {
        { fs.cx - f, fs.cy - f, 1, 1 },
        { fs.cx + f, fs.cy - f, -1, 1 },
        { fs.cx - f, fs.cy + f, 1, -1 },
        { fs.cx + f, fs.cy + f, -1, -1 },
    }
    for _, c in ipairs(corners) do
        local x, y, sx, sy = c[1], c[2], c[3], c[4]
        local x0 = sx > 0 and x or x - arm
        local y0 = sy > 0 and y or y - th
        out[#out + 1] = fill(IVORY, a, rect_path(x0, y0, arm, th))
        local xv = sx > 0 and x or x - th
        local yv = sy > 0 and y or y - arm
        out[#out + 1] = fill(IVORY, a, rect_path(xv, yv, th, arm))
    end


    return table.concat(out, "\n")
end

local function render()
    if state.w <= 0 or state.h <= 0 then
        return
    end
    local data = ""
    if state.visible then
        data = draw_bar()
    end
    if osd.data == data and osd.res_x == state.w and osd.res_y == state.h then
        return
    end
    osd.res_x = state.w
    osd.res_y = state.h
    osd.z = OSD_Z
    osd.data = data
    osd:update()
end

local function show()
    state.visible = true
    state.hide_at = mp.get_time() + HIDE_AFTER
    render()
end

local function hide()
    state.visible = false
    render()
end

-- ----------------------------------------------------------- proof report

local proof_shot = os.getenv("MIVO_BAR_PROOF_SHOT")
local proof_delay = tonumber(os.getenv("MIVO_BAR_PROOF_DELAY") or "6") or 6

-- Proof runs leave a marker the moment the script is up, so a missing
-- report can be told apart from a script that never loaded.
if proof_shot then
    local f = io.open(proof_shot .. ".loaded", "w")
    if f then
        f:write("mivo_bar.lua loaded, mpv=" .. tostring(mp.get_property("mpv-version")) .. "\n")
        f:close()
    end
end

local function jstr(v)
    local s = tostring(v)
    s = s:gsub("\\", "\\\\")
    s = s:gsub('"', '\\"')
    s = s:gsub("\n", " ")
    return '"' .. s .. '"'
end

local function write_report(path, fields)
    local keys = {}
    for k in pairs(fields) do
        keys[#keys + 1] = k
    end
    table.sort(keys)
    local parts = {}
    for _, k in ipairs(keys) do
        local v = fields[k]
        if type(v) == "number" then
            parts[#parts + 1] = jstr(k) .. ": " .. tostring(v)
        elseif type(v) == "boolean" then
            parts[#parts + 1] = jstr(k) .. ": " .. tostring(v)
        else
            parts[#parts + 1] = jstr(k) .. ": " .. jstr(v)
        end
    end
    local f = io.open(path, "w")
    if not f then
        return false
    end
    f:write("{\n  " .. table.concat(parts, ",\n  ") .. "\n}\n")
    f:close()
    return true
end

local function file_size(path)
    local f = io.open(path, "rb")
    if not f then
        return 0
    end
    local size = f:seek("end") or 0
    f:close()
    return size
end

local function take_proof_shot()
    state.visible = true
    render()
    local shot = proof_shot
    -- "window" is the only mode that carries the OSD, which is where the
    -- bar lives; it is scaled to the window, not to the video.
    local mode = "window"
    mp.command_native({ "screenshot-to-file", shot, mode })
    local size = file_size(shot)
    if size <= 0 then
        -- Fall back to the picture alone rather than leaving nothing, and
        -- record which mode produced the file so the proof can tell them
        -- apart.
        mode = "subtitles"
        mp.command_native({ "screenshot-to-file", shot, mode })
        size = file_size(shot)
    end
    local L = layout()
    local ok = write_report(shot .. ".json", {
        mpv_version = mp.get_property("mpv-version") or "",
        video_width = mp.get_property_number("width") or 0,
        video_height = mp.get_property_number("height") or 0,
        osd_width = state.w,
        osd_height = state.h,
        bar_height = L.bar_h,
        bar_top = L.top,
        time_pos = state.time,
        duration = state.duration,
        paused = state.pause,
        shot_mode = mode,
        shot_bytes = size,
        overlay_bytes = #(osd.data or ""),
        script = "mivo_bar.lua",
    })
    return ok, size
end

-- ------------------------------------------------------------- mpv wiring

local function request_render()
    if state.w > 0 and state.h > 0 then
        render()
    end
end

mp.observe_property("osd-dimensions", "native", function(_, v)
    if v then
        state.w = v.w or 0
        state.h = v.h or 0
        render()
    end
end)
mp.observe_property("duration", "number", function(_, v)
    state.duration = v or 0
    request_render()
end)
mp.observe_property("time-pos", "number", function(_, v)
    state.time = v or 0
    request_render()
end)
mp.observe_property("pause", "bool", function(_, v)
    state.pause = v and true or false
    if state.pause then
        show()
    else
        state.hide_at = mp.get_time() + HIDE_AFTER
    end
    request_render()
end)
mp.observe_property("volume", "number", function(_, v)
    state.volume = v or 0
    request_render()
end)
mp.observe_property("mute", "bool", function(_, v)
    state.mute = v and true or false
    request_render()
end)
mp.observe_property("sid", "native", function(_, v)
    state.subs = (v ~= nil and v ~= false and v ~= "no")
    request_render()
end)
mp.observe_property("current-tracks/video", "native", function(_, v)
    if v and v.demux_h then
        state.vheight = v.demux_h
    elseif v and v.h then
        state.vheight = v.h
    else
        state.vheight = 0
    end
    request_render()
end)

-- Hit testing, in the same pixels the bar is drawn in.
local function hit_test(px, py)
    local L = layout()
    if py >= L.top - 6 then
        if math.abs(py - L.track.y) <= 12 and px >= L.track.x0 - 6 and px <= L.track.x1 + 6 then
            return "track", L
        end
        local function in_circle(c)
            local dx, dy = px - c.cx, py - c.cy
            local rr = c.r + 8
            return dx * dx + dy * dy <= rr * rr
        end
        if in_circle(L.play) then return "play", L end
        if in_circle(L.back) then return "back", L end
        if in_circle(L.fwd) then return "fwd", L end
        if in_circle(L.vol) then return "vol", L end
        if in_circle(L.fs) then return "fs", L end
        if math.abs(px - L.cc.cx) <= L.cc.w / 2 + 6
            and math.abs(py - L.cc.cy) <= L.cc.h / 2 + 6 then
            return "cc", L
        end
        return "bar", L
    end
    return nil, L
end

local function seek_to_mouse(px)
    local L = layout()
    local tw = L.track.x1 - L.track.x0
    if tw <= 0 then
        return
    end
    local p = (px - L.track.x0) / tw
    if p < 0 then p = 0 end
    if p > 1 then p = 1 end
    mp.commandv("seek", string.format("%.4f", p * 100), "absolute-percent")
end

local function mouse_pos()
    local x, y = mp.get_mouse_pos()
    return x, y
end

mp.set_key_bindings({
    { "mouse_move", function()
        local px, py = mouse_pos()
        local id = hit_test(px, py)
        local was_hover = state.hover
        state.hover = id
        state.in_bar = id ~= nil
        if state.held == "track" then
            seek_to_mouse(px)
        end
        if not state.visible then
            show()
        else
            state.hide_at = mp.get_time() + HIDE_AFTER
        end
        if was_hover ~= id then
            render()
        end
    end },
    { "mouse_leave", function()
        state.hover = nil
        state.in_bar = false
        render()
    end },
}, "mivo_bar", "force")
mp.enable_key_bindings("mivo_bar")

mp.set_key_bindings({
    { "mbtn_left", function()
        local px, py = mouse_pos()
        local id = hit_test(px, py)
        state.held = nil
        if id == "play" then
            mp.commandv("cycle", "pause")
        elseif id == "back" then
            mp.commandv("seek", "-10", "relative")
        elseif id == "fwd" then
            mp.commandv("seek", "10", "relative")
        elseif id == "vol" then
            mp.commandv("cycle", "mute")
        elseif id == "cc" then
            mp.commandv("cycle", "sub")
        elseif id == "fs" then
            mp.commandv("cycle", "fullscreen")
        elseif id == "track" then
            seek_to_mouse(px)
            show()
        elseif not state.visible then
            mp.commandv("cycle", "pause")
        end
        render()
    end, function()
        local px, py = mouse_pos()
        local id = hit_test(px, py)
        if id == "track" then
            state.held = "track"
            seek_to_mouse(px)
            render()
        end
    end },
    { "mbtn_left_dbl", "ignore" },
    { "wheel_up", function()
        mp.commandv("add", "volume", "5")
    end },
    { "wheel_down", function()
        mp.commandv("add", "volume", "-5")
    end },
}, "mivo_input", "force")
mp.enable_key_bindings("mivo_input")

mp.add_periodic_timer(0.5, function()
    if proof_shot then
        return
    end
    if state.visible and not state.pause and state.held == nil and not state.in_bar
        and mp.get_time() > (state.hide_at or 0) then
        hide()
    end
end)

-- One shot per file, whether the event arrives or the file was already
-- playing when the script attached.
local proof_armed = false
local function arm_proof()
    if not proof_shot or proof_armed then
        return
    end
    proof_armed = true
    mp.add_timeout(proof_delay, function()
        local ok, result = take_proof_shot()
        mp.log("info", string.format("mivo bar proof shot=%s ok=%s result=%s",
            tostring(proof_shot), tostring(ok), tostring(result)))
    end)
end

mp.register_event("file-loaded", function()
    show()
    arm_proof()
end)

-- Attached to a handle that is already playing: no file-loaded will come.
if (mp.get_property_number("duration") or 0) > 0 then
    mp.add_timeout(0.5, function()
        show()
        arm_proof()
    end)
end

mp.register_event("shutdown", function()
    osd:remove()
end)

show()
