-- Mivo's own control bar, drawn over the native mpv picture.
--
-- The app loads this script with --osc=no (mpv_window.rs), so this is the
-- only chrome over the video: it runs inside mpv, draws through mpv's own
-- OSD overlay, and needs no second window and no compositing trick.
--
-- The numbers come from the player bar implementation spec (v1, 23 December
-- 2026). One script unit is one device pixel: the overlay is submitted with
-- res_x/res_y equal to the output size and mpv writes the same values into
-- the ASS header, so the table in section 5 of the spec can be used as is,
-- multiplied by the tier scale.
--
-- Tier A is implemented as specified. Tiers B and C are a marked derivation
-- (see metrics()) until the designer's tables for them land.
--
-- Proof hook: when MIVO_BAR_PROOF_SHOT is set, the bar stays visible and,
-- once the file is loaded, the script saves the mpv window (picture + this
-- bar) to that path and writes a JSON report beside it. Without that
-- variable none of the proof code runs.

local mp = require "mp"

local OSD_Z = 1000
local HIDE_AFTER = 2.5

-- Colour tokens, spec section 9 (&HAABBGGRR).
local RED = "&H005244F0" -- #F04452
local IVORY = "&H00EEEEF2" -- #F2EEEE
local MUTE = "&H61EEEEF2" -- rgba(242,238,238,.62)
local DIM = "&H94EEEEF2" -- rgba(242,238,238,.42)
local TIME = "&H38EEEEF2" -- rgba(242,238,238,.78)
local TIMER = "&H66EEEEF2" -- rgba(242,238,238,.60)
local TRACK = "&HCCFFFFFF" -- rgba(255,255,255,.20)
local BUF = "&HA8FFFFFF" -- rgba(255,255,255,.34)
local CHAP = "&H94FFFFFF" -- rgba(255,255,255,.42)
local HOVER = "&HE3FFFFFF" -- rgba(255,255,255,.11)
local CHIPBG = "&HF2FFFFFF" -- rgba(255,255,255,.05)
local CHIPON = "&HD15244F0" -- rgba(240,68,82,.18)
local CHIPONBD = "&H735244F0" -- rgba(240,68,82,.55)
local DISCBG = "&H6B0F0C0C" -- rgba(12,12,15,.58)
local DISCBD = "&HC2FFFFFF" -- rgba(255,255,255,.24)
local WHITE = "&H00FFFFFF"
local BLACK = "&H00000000"
local OPAQUE = 0x00

-- The scrim, spec section 4 as the designer amended it: pure black, opacity
-- on this curve, the fractions measured from the frame's bottom edge as a
-- share of the scrim height (the tier's own 400 / 320 / 260 px).
local SCRIM_STOPS = {
    { 0.00, 0.96 }, { 0.10, 0.86 }, { 0.26, 0.60 },
    { 0.52, 0.26 }, { 0.74, 0.06 }, { 1.00, 0.00 },
}
-- The top bar carries the mirror of the same curve: 0.62 at the top edge.
local TOPSCRIM_PEAK = 0.62

-- Families built for the overlay (fonts/ beside this script).
local F_DISPLAY = "Mivo Display"
local F_TEXT = "Mivo Text"
local F_TEXT_BOLD = "Mivo Text Bold"
local F_TEXT_BLACK = "Mivo Text Black"

local state = {
    w = 0, -- window size
    h = 0,
    ox = 0, -- frame rect inside the window (letterbox aware)
    oy = 0,
    fw = 0,
    fh = 0,
    duration = 0,
    time = 0,
    cache_time = 0,
    pause = false,
    volume = 100,
    mute = false,
    subs = false,
    aid = nil,
    aid_count = 0,
    speed = 1.0,
    vheight = 0,
    chapters = nil,
    playlist_pos = 0,
    playlist_count = 0,
    title = "",
    visible = false,
    hide_at = 0,
    hover = nil,
    held = nil,
    in_bar = false,
    fad_in = 0,
    fad_out = 0,
}

local osd = mp.create_osd_overlay("ass-events")

-- ---------------------------------------------------------------- helpers

local function round(v)
    return math.floor(v + 0.5)
end

local function fmt_time(t, with_hours)
    if type(t) ~= "number" or t ~= t or t < 0 then
        t = 0
    end
    t = math.floor(t + 0.5)
    local h = math.floor(t / 3600)
    local m = math.floor((t % 3600) / 60)
    local s = t % 60
    if h > 0 or with_hours then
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

local function fade_tag()
    if state.fad_in > 0 then
        return string.format("\\fad(%d,0)", state.fad_in)
    end
    if state.fad_out > 0 then
        return string.format("\\fad(0,%d)", state.fad_out)
    end
    return ""
end

-- Colour tokens are &HAABBGGRR, alpha first and inverted (spec section 9).
-- The ASS tags want the two apart, so split them here; an explicit alpha
-- argument overrides the token's own (hover states), 0 or nil keeps it.
local function split_color(token, alpha)
    local hex = tostring(token):gsub("&H", ""):gsub("&", "")
    local a, body
    if #hex == 8 then
        a = hex:sub(1, 2)
        body = "&H" .. hex:sub(3)
    else
        a = "00"
        body = "&H" .. hex
    end
    if alpha ~= nil and alpha ~= 0 then
        a = string.format("%02X", alpha)
    end
    return body, a
end

local function fill(color, alpha, path)
    local body, a = split_color(color, alpha)
    return string.format(
        "{\\an7\\pos(0,0)%s\\p1\\bord0\\shad0\\1c%s\\1a&H%s&}%s{\\p0}",
        fade_tag(), body, a, path)
end

local function stroke(color, alpha, width, path)
    local body, a = split_color(color, alpha)
    return string.format(
        "{\\an7\\pos(0,0)%s\\p1\\bord%d\\shad0\\1a&HFF&\\3c%s\\3a&H%s&}%s{\\p0}",
        fade_tag(), width, body, a, path)
end

-- label(x, y, size, family, weight, color, alpha, tracking, text)
-- x,y is the top-left of the text box (an7).
local function label(x, y, size, family, weight, color, alpha, tracking, text)
    local body, a = split_color(color, alpha)
    return string.format(
        "{\\an7\\pos(%d,%d)%s\\p0\\bord0\\shad0\\fn%s\\fs%d\\b%d\\1c%s\\1a&H%s&\\fsp%s}%s",
        round(x), round(y), fade_tag(), family, round(size), weight,
        body, a, tracking or "0", esc(text))
end

-- Centred text: x,y is the middle of the box (an5).
local function label_mid(x, y, size, family, weight, color, alpha, tracking, text)
    local body, a = split_color(color, alpha)
    return string.format(
        "{\\an5\\pos(%d,%d)%s\\p0\\bord0\\shad0\\fn%s\\fs%d\\b%d\\1c%s\\1a&H%s&\\fsp%s}%s",
        round(x), round(y), fade_tag(), family, round(size), weight,
        body, a, tracking or "0", esc(text))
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
    if r > w / 2 then r = w / 2 end
    if r > h / 2 then r = h / 2 end
    local k = r * 0.5523
    local p = {}
    local function add(s) p[#p + 1] = s end
    add(string.format("m %.1f %.1f", x + r, y))
    add(string.format("l %.1f %.1f", x + w - r, y))
    add(string.format("b %.1f %.1f %.1f %.1f %.1f %.1f", x + w - r + k, y, x + w, y + r - k, x + w, y + r))
    add(string.format("l %.1f %.1f", x + w, y + h - r))
    add(string.format("b %.1f %.1f %.1f %.1f %.1f %.1f", x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h))
    add(string.format("l %.1f %.1f", x + r, y + h))
    add(string.format("b %.1f %.1f %.1f %.1f %.1f %.1f", x + r - k, y + h, x, y + h - r + k, x, y + h - r))
    add(string.format("l %.1f %.1f", x, y + r))
    add(string.format("b %.1f %.1f %.1f %.1f %.1f %.1f", x, y + r - k, x + r - k, y, x + r, y))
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

-- The three tiers, from the spec's element tables (tier A section 5, tiers
-- B and C from the companion sheet). One script unit is one output pixel.
-- Tier A is scaled by s; B and C are fixed pixel values at any width in
-- their range, with both clusters anchored to their edges and the rail
-- taking the difference.
local TIERS = {
    A = {
        side = 46, ctrl = 52, icon = 44, gap = 4, bottom = 26, rail_row = 18,
        track_h = 4, knob = 13, title = 22, time = 11.5, chip = 13.5,
        chip_w = 49, rail_gap = 16, vol_rail_w = 94, vol_gap = 2,
        vol_rail_h = 4, vol_knob = 12, top_inset = 30, scrim = 400,
        top_h = 118, play_glyph = 32, icon_glyph = 23, time_box = 44,
        time_h = 18, title_x = 58, back_title_gap = 16, has_chip = true,
        has_next = true, chap_h = 10,
        left = { play = 46, back = 102, fwd = 150, vol = 198, vol_rail = 244 },
        -- Absolute tier A x at 1600 minus the frame width: 1313, 1361,
        -- 1409, 1462, 1510.
        right = { sub = -287, audio = -239, chip = -191, next = -138, fs = -90 },
    },
    B = {
        side = 36, ctrl = 48, icon = 40, gap = 4, bottom = 22, rail_row = 18,
        track_h = 4, knob = 12, title = 20, time = 11, chip = 12,
        chip_w = 42, rail_gap = 14, vol_rail_w = 84, vol_gap = 2,
        vol_rail_h = 4, vol_knob = 11, top_inset = 26, scrim = 320,
        top_h = 104, play_glyph = 29, icon_glyph = 21, time_box = 40,
        time_h = 16, title_x = 54, back_title_gap = 16, has_chip = true,
        has_next = true, chap_h = 9,
        left = { play = 36, back = 88, fwd = 132, vol = 176, vol_rail = 218 },
        right = { sub = -254, audio = -210, chip = -166, next = -120, fs = -76 },
    },
    C = {
        side = 28, ctrl = 40, icon = 34, gap = 3, bottom = 18, rail_row = 16,
        track_h = 4, knob = 12, title = 18, time = 10.5, chip = 0,
        chip_w = 0, rail_gap = 10, vol_rail_w = 64, vol_gap = 2,
        vol_rail_h = 4, vol_knob = 10, top_inset = 22, scrim = 260,
        top_h = 92, play_glyph = 24, icon_glyph = 18, time_box = 36,
        time_h = 15, title_x = 46, back_title_gap = 12, has_chip = false,
        has_next = false, chap_h = 9,
        -- The corrected sheet's own worked x values: 3 px between the small
        -- icons, 6 px after the play disc, 2 px before the volume rail.
        left = { play = 28, back = 74, fwd = 111, vol = 148, vol_rail = 184 },
        -- Tier C drops the speed chip and the next-episode button; both stay
        -- reachable from the panel and the keys, and nothing replaces them.
        right = { sub = -136, audio = -99, fs = -62 },
    },
}

local function metrics()
    local fw, fh = state.fw, state.fh
    local tier, s
    if fw >= 1280 then
        tier = "A"
        s = math.min(fw / 1600, 1.25)
    elseif fw >= 960 then
        tier = "B"
        s = 1
    else
        tier = "C"
        s = 1
    end
    local T = TIERS[tier]
    local M = { tier = tier, s = s, fw = fw, fh = fh, left = state.ox }
    local function px(v)
        return v * s
    end
    M.side = px(T.side)
    M.ctrl = px(T.ctrl)
    M.icon = px(T.icon)
    M.gap = px(T.gap)
    M.bottom = px(T.bottom)
    M.rail_row = px(T.rail_row)
    M.track_h = px(T.track_h)
    M.knob = px(T.knob)
    M.title_size = px(T.title)
    M.time_size = px(T.time)
    M.chip_size = px(T.chip)
    M.chip_w = px(T.chip_w)
    M.rail_gap = px(T.rail_gap)
    M.vol_rail_w = px(T.vol_rail_w)
    M.vol_gap = px(T.vol_gap)
    M.vol_rail_h = px(T.vol_rail_h)
    M.vol_knob = px(T.vol_knob)
    M.top_inset = px(T.top_inset)
    M.scrim = px(T.scrim)
    M.top_h = px(T.top_h)
    M.play_glyph = px(T.play_glyph)
    M.icon_glyph = px(T.icon_glyph)
    M.time_box = px(T.time_box)
    M.time_h = px(T.time_h)
    M.title_x = px(T.title_x)
    M.chap_h = px(T.chap_h)
    M.has_chip = T.has_chip
    M.has_next = T.has_next

    M.ctrl_row_bottom = M.bottom
    M.ctrl_row_top = M.bottom + M.ctrl
    M.rail_top = M.ctrl_row_top + M.gap + M.rail_row
    M.band = M.rail_top

    local y_icon = M.ctrl_row_bottom + (M.ctrl - M.icon) / 2
    local frame_right = M.left + M.fw

    M.play_box = { x = M.left + px(T.left.play), y = M.ctrl_row_bottom, w = M.ctrl, h = M.ctrl }
    M.back_box = { x = M.left + px(T.left.back), y = y_icon, w = M.icon, h = M.icon }
    M.fwd_box = { x = M.left + px(T.left.fwd), y = y_icon, w = M.icon, h = M.icon }
    M.vol_box = { x = M.left + px(T.left.vol), y = y_icon, w = M.icon, h = M.icon }
    M.vol_rail = {
        x = M.left + px(T.left.vol_rail),
        y = M.ctrl_row_bottom + (M.ctrl - M.vol_rail_h) / 2,
        w = M.vol_rail_w,
        h = M.vol_rail_h,
    }

    local function right_box(offset, w, h, y)
        return { x = frame_right + px(offset), y = y, w = w, h = h }
    end
    M.fs_box = right_box(T.right.fs, M.icon, M.icon, y_icon)
    if M.has_next then
        M.next_box = right_box(T.right.next, M.icon, M.icon, y_icon)
    end
    if M.has_chip then
        M.chip_box = right_box(T.right.chip, M.chip_w, M.icon, M.ctrl_row_bottom)
    end
    M.audio_box = right_box(T.right.audio, M.icon, M.icon, y_icon)
    M.sub_box = right_box(T.right.sub, M.icon, M.icon, y_icon)

    local rail_y = M.ctrl_row_top + M.gap + (M.rail_row - M.time_h) / 2
    local time_w = M.time_box
    M.time_box = { x = M.left + M.side, y = rail_y, w = time_w, h = M.time_h }
    M.remain_box = { x = frame_right - M.side - time_w, y = rail_y, w = time_w, h = M.time_h }
    local track_x = M.left + M.side + time_w + M.rail_gap
    M.track = {
        x = track_x,
        y = M.ctrl_row_top + M.gap + (M.rail_row - M.track_h) / 2,
        w = (frame_right - M.side - time_w - M.rail_gap) - track_x,
        h = M.track_h,
    }
    M.title_pos = { x = M.left + M.side + M.title_x, y = M.top_inset }
    return M
end

-- y measured from the frame bottom to an ASS y for the frame's own top.
local function Y(M, y_from_bottom)
    return state.oy + M.fh - y_from_bottom
end

local function progress(M)
    if state.duration and state.duration > 0 then
        local p = state.time / state.duration
        if p < 0 then p = 0 end
        if p > 1 then p = 1 end
        return p
    end
    return 0
end

-- --------------------------------------------------------------- drawing

local function draw_glyph_play(M, box, paused)
    local cx, cy = box.x + box.w / 2, Y(M, box.y + box.h / 2)
    if paused then
        local s = M.play_glyph * 0.5
        return fill(WHITE, OPAQUE, poly_path({
            { cx - s * 0.45, cy - s },
            { cx + s * 0.75, cy },
            { cx - s * 0.45, cy + s },
        }))
    end
    local bw = math.max(3 * M.s, M.play_glyph * 0.19)
    local bh = M.play_glyph * 0.92
    return fill(WHITE, OPAQUE, rect_path(cx - bw * 1.9, cy - bh / 2, bw, bh))
        .. "\n" .. fill(WHITE, OPAQUE, rect_path(cx + bw * 0.9, cy - bh / 2, bw, bh))
end

local function draw_chevrons(M, box, dir, color, alpha)
    local cx, cy = box.x + box.w / 2, Y(M, box.y + box.h / 2)
    local s = M.icon_glyph * 0.5
    local out = {}
    for i = -1, 1, 2 do
        local x = cx + i * s * 0.55
        out[#out + 1] = fill(color, alpha, poly_path({
            { x - dir * s * 0.30, cy - s },
            { x + dir * s * 0.42, cy },
            { x - dir * s * 0.30, cy + s },
        }))
    end
    return table.concat(out, "\n")
end

local function draw_speaker(M, box, color, alpha, muted)
    local cx, cy = box.x + box.w / 2, Y(M, box.y + box.h / 2)
    local s = M.icon_glyph * 0.5
    local out = {}
    out[#out + 1] = fill(color, alpha, poly_path({
        { cx - s * 0.95, cy - s * 0.30 },
        { cx - s * 0.42, cy - s * 0.30 },
        { cx + s * 0.10, cy - s * 0.85 },
        { cx + s * 0.10, cy + s * 0.85 },
        { cx - s * 0.42, cy + s * 0.30 },
        { cx - s * 0.95, cy + s * 0.30 },
    }))
    if muted then
        out[#out + 1] = fill(RED, OPAQUE, poly_path({
            { cx + s * 0.15, cy - s * 0.95 },
            { cx + s * 0.40, cy - s * 0.95 },
            { cx + s * 1.25, cy + s * 0.85 },
            { cx + s * 1.00, cy + s * 0.85 },
        }))
    else
        out[#out + 1] = fill(color, alpha, poly_path({
            { cx + s * 0.42, cy - s * 0.42 },
            { cx + s * 0.72, cy - s * 0.42 },
            { cx + s * 0.72, cy + s * 0.42 },
            { cx + s * 0.42, cy + s * 0.42 },
        }))
    end
    return table.concat(out, "\n")
end

-- Subtitles: a caption box with two lines in it.
local function draw_caption_glyph(M, box, color, alpha)
    local cx, cy = box.x + box.w / 2, Y(M, box.y + box.h / 2)
    local s = M.icon_glyph * 0.5
    local out = {}
    out[#out + 1] = stroke(color, alpha, math.max(1, round(1.6 * M.s)),
        rr_path(cx - s * 0.95, cy - s * 0.62, s * 1.9, s * 1.24, 2 * M.s))
    out[#out + 1] = fill(color, alpha, rect_path(cx - s * 0.55, cy + s * 0.06, s * 0.55, math.max(1, 1.6 * M.s)))
    out[#out + 1] = fill(color, alpha, rect_path(cx + s * 0.10, cy + s * 0.06, s * 0.45, math.max(1, 1.6 * M.s)))
    return table.concat(out, "\n")
end

-- Audio: a waveform, so it never reads as the volume control.
local function draw_audio_glyph(M, box, color, alpha)
    local cx, cy = box.x + box.w / 2, Y(M, box.y + box.h / 2)
    local s = M.icon_glyph * 0.5
    local bar = math.max(2 * M.s, 2)
    local out = {}
    local heights = { 0.45, 0.95, 0.62, 0.80 }
    for i = 1, 4 do
        local h = s * heights[i]
        local x = cx - s * 0.72 + (i - 1) * s * 0.48
        out[#out + 1] = fill(color, alpha, rr_path(x, cy - h, bar, h * 2, bar / 2))
    end
    return table.concat(out, "\n")
end

local function draw_next_glyph(M, box, color, alpha)
    local cx, cy = box.x + box.w / 2, Y(M, box.y + box.h / 2)
    local s = M.icon_glyph * 0.5
    local out = {}
    out[#out + 1] = fill(color, alpha, poly_path({
        { cx - s * 0.75, cy - s },
        { cx + s * 0.05, cy },
        { cx - s * 0.75, cy + s },
    }))
    out[#out + 1] = fill(color, alpha, rect_path(cx + s * 0.25, cy - s, math.max(2 * M.s, 2), s * 2))
    return table.concat(out, "\n")
end

local function draw_fullscreen_glyph(M, box, color, alpha)
    local cx, cy = box.x + box.w / 2, Y(M, box.y + box.h / 2)
    local f = M.icon_glyph * 0.5
    local arm = f * 0.62
    local th = math.max(1, round(1.8 * M.s))
    local out = {}
    local corners = {
        { cx - f, cy - f, 1, 1 },
        { cx + f, cy - f, -1, 1 },
        { cx - f, cy + f, 1, -1 },
        { cx + f, cy + f, -1, -1 },
    }
    for _, c in ipairs(corners) do
        local x, y, sx, sy = c[1], c[2], c[3], c[4]
        local x0 = sx > 0 and x or x - arm
        local y0 = sy > 0 and y or y - th
        out[#out + 1] = fill(color, alpha, rect_path(x0, y0, arm, th))
        local xv = sx > 0 and x or x - th
        local yv = sy > 0 and y or y - arm
        out[#out + 1] = fill(color, alpha, rect_path(xv, yv, th, arm))
    end
    return table.concat(out, "\n")
end

local function draw_bar()
    local M = metrics()
    local out = {}
    local hovered = function(id)
        return state.hover == id or state.held == id
    end
    local hover_disc = function(box)
        return fill(HOVER, OPAQUE, circle_path(box.x + box.w / 2, Y(M, box.y + box.h / 2), box.w / 2))
    end

    -- Scrim. ASS has no gradient fill, and an overlay-add image lands above
    -- this layer, so the ramp is one full-width rect per pixel row, rows
    -- abutting exactly with no overlap: the curve moves under one 8-bit step
    -- per row, so the steps cannot band, and the overlap that did band is
    -- gone. Height is the tier's scrim height, bottom-anchored; the top bar
    -- carries the mirror of the same curve at its own height.
    local function scrim_alpha(t)
        local st = SCRIM_STOPS
        if t <= st[1][1] then return st[1][2] end
        for i = 2, #st do
            local t1, a1 = st[i][1], st[i][2]
            if t <= t1 then
                local t0, a0 = st[i - 1][1], st[i - 1][2]
                return a0 + (a1 - a0) * (t - t0) / (t1 - t0)
            end
        end
        return st[#st][2]
    end

    local function scrim_rows(height, peak)
        local n = math.max(1, math.floor(height))
        local rows = { n = n }
        for i = 0, n - 1 do
            local a = scrim_alpha((i + 0.5) / n) / SCRIM_STOPS[1][2] * peak
            rows[i + 1] = math.floor(a * 255 + 0.5)
        end
        return rows
    end

    -- fill()'s alpha argument is ASS transparency: 0 opaque, 255 clear.
    local bottom = scrim_rows(M.scrim, SCRIM_STOPS[1][2])
    for i = 0, bottom.n - 1 do
        -- Row 0 is the frame's bottom edge: the dark end of the curve.
        out[#out + 1] = fill(BLACK, 255 - bottom[i + 1],
            rect_path(state.ox, state.oy + M.fh - (i + 1), M.fw, 1))
    end
    local top = scrim_rows(M.top_h, TOPSCRIM_PEAK)
    for i = 0, top.n - 1 do
        out[#out + 1] = fill(BLACK, 255 - top[i + 1],
            rect_path(state.ox, state.oy + i, M.fw, 1))
    end

    -- Title: the real media title, nothing invented.
    if state.title and #state.title > 0 then
        local cap = M.tier == "A" and 46 or (M.tier == "B" and 30 or 24)
        local text = state.title
        if #text > cap then
            text = text:sub(1, cap - 1) .. "…"
        end
        out[#out + 1] = label(M.title_pos.x, M.title_pos.y, M.title_size,
            F_DISPLAY, 700, IVORY, OPAQUE, string.format("%.2f", -0.01 * M.title_size), text)
    end

    -- Rail row.
    local p = progress(M)
    local t = M.track
    local hours = state.duration >= 3600
    out[#out + 1] = fill(TRACK, OPAQUE, rr_path(t.x, Y(M, t.y + t.h), t.w, t.h, t.h / 2))
    if state.cache_time and state.duration > 0 then
        local bp = math.min(1, math.max(0, state.cache_time / state.duration))
        if bp > p then
            out[#out + 1] = fill(BUF, OPAQUE,
                rr_path(t.x + t.w * p, Y(M, t.y + t.h), t.w * (bp - p), t.h, t.h / 2))
        end
    end
    if p > 0 then
        out[#out + 1] = fill(RED, OPAQUE,
            rr_path(t.x, Y(M, t.y + t.h), math.max(t.h, t.w * p), t.h, t.h / 2))
    end
    -- Chapter ticks, when the file has chapters.
    if state.chapters and #state.chapters > 1 and state.duration > 0 then
        for _, ch in ipairs(state.chapters) do
            if ch.time > 0 then
                local cx = t.x + t.w * math.min(1, ch.time / state.duration)
                local a = (state.hover == "track") and OPAQUE or 0x66
                out[#out + 1] = fill(CHAP, a, rect_path(cx, Y(M, t.y + t.h + 3 * M.s), math.max(1, M.s), t.h + 6 * M.s))
            end
        end
    end
    local knob_r = (state.hover == "track" or state.held == "track") and M.knob / 2 + 2 * M.s or M.knob / 2
    out[#out + 1] = fill(WHITE, OPAQUE, circle_path(t.x + t.w * p, Y(M, t.y + t.h / 2), knob_r))

    -- Elapsed left-aligned in its box, remaining right-aligned: the jitter
    -- stays in the empty space (spec section 10).
    local tb = M.time_box
    out[#out + 1] = label(tb.x, Y(M, tb.y + tb.h), M.time_size, F_TEXT_BOLD, 700,
        TIME, OPAQUE, string.format("%.2f", 0.02 * M.time_size), fmt_time(state.time, hours))
    local rb = M.remain_box
    local remain = math.max(0, (state.duration or 0) - state.time)
    local rb_body, rb_alpha = split_color(TIMER, nil)
    out[#out + 1] = string.format(
        "{\\an7\\pos(%d,%d)%s\\p0\\bord0\\shad0\\fn%s\\fs%d\\b700\\1c%s\\1a&H%s&\\fsp%s\\q2}%s",
        round(rb.x + rb.w), round(Y(M, rb.y + rb.h)), fade_tag(), F_TEXT_BOLD,
        round(M.time_size), rb_body, rb_alpha, string.format("%.2f", 0.02 * M.time_size),
        esc("-" .. fmt_time(remain, hours)))

    -- Play disc: dark frosted, white glyph. Red is state, not a button.
    local pb = M.play_box
    local pcx, pcy = pb.x + pb.w / 2, Y(M, pb.y + pb.h / 2)
    out[#out + 1] = fill(DISCBG, OPAQUE, circle_path(pcx, pcy, pb.w / 2))
    out[#out + 1] = stroke(DISCBD, OPAQUE, 1, circle_path(pcx, pcy, pb.w / 2))
    out[#out + 1] = draw_glyph_play(M, pb, state.pause)

    -- Skip back / forward.
    if hovered("back") then out[#out + 1] = hover_disc(M.back_box) end
    out[#out + 1] = draw_chevrons(M, M.back_box, -1, WHITE, hovered("back") and OPAQUE or 0x33)
    if hovered("fwd") then out[#out + 1] = hover_disc(M.fwd_box) end
    out[#out + 1] = draw_chevrons(M, M.fwd_box, 1, WHITE, hovered("fwd") and OPAQUE or 0x33)

    -- Volume: icon plus its own rail.
    if hovered("vol") then out[#out + 1] = hover_disc(M.vol_box) end
    out[#out + 1] = draw_speaker(M, M.vol_box, WHITE, hovered("vol") and OPAQUE or 0x33,
        state.mute or state.volume <= 0)
    local vr = M.vol_rail
    local vp = math.max(0, math.min(1, (state.mute and 0 or state.volume) / 100))
    out[#out + 1] = fill(TRACK, OPAQUE, rr_path(vr.x, Y(M, vr.y + vr.h), vr.w, vr.h, vr.h / 2))
    if vp > 0 then
        out[#out + 1] = fill(WHITE, OPAQUE,
            rr_path(vr.x, Y(M, vr.y + vr.h), math.max(vr.h, vr.w * vp), vr.h, vr.h / 2))
    end
    out[#out + 1] = fill(WHITE, OPAQUE,
        circle_path(vr.x + vr.w * vp, Y(M, vr.y + vr.h / 2), math.max(5 * M.s, vr.h)))

    -- Right cluster.
    local sub_color = state.subs and RED or WHITE
    if hovered("sub") then out[#out + 1] = hover_disc(M.sub_box) end
    out[#out + 1] = draw_caption_glyph(M, M.sub_box, sub_color,
        (state.subs or hovered("sub")) and OPAQUE or 0x33)

    if hovered("audio") then out[#out + 1] = hover_disc(M.audio_box) end
    out[#out + 1] = draw_audio_glyph(M, M.audio_box, WHITE,
        (state.aid_count > 1 or hovered("audio")) and OPAQUE or 0x33)

    local chip = M.chip_box
    local speed_text = string.format("%.1fx", state.speed or 1.0)
    out[#out + 1] = fill(CHIPBG, OPAQUE, rr_path(chip.x, Y(M, chip.y + chip.h), chip.w, chip.h, 11 * M.s))
    out[#out + 1] = label_mid(chip.x + chip.w / 2, Y(M, chip.y + chip.h / 2), M.chip_size,
        F_TEXT_BOLD, 700, WHITE, hovered("speed") and OPAQUE or 0x22, "0", speed_text)

    if state.playlist_count > state.playlist_pos + 1 then
        if hovered("next") then out[#out + 1] = hover_disc(M.next_box) end
        out[#out + 1] = draw_next_glyph(M, M.next_box, WHITE, hovered("next") and OPAQUE or 0x33)
    end

    if hovered("fs") then out[#out + 1] = hover_disc(M.fs_box) end
    out[#out + 1] = draw_fullscreen_glyph(M, M.fs_box, WHITE, hovered("fs") and OPAQUE or 0x33)

    return table.concat(out, "\n")
end

local function render()
    if state.fw <= 0 or state.fh <= 0 then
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
    state.fad_in, state.fad_out = 0, 0
end

local function show()
    if not state.visible then
        state.fad_in = 160
        state.fad_out = 0
    end
    state.visible = true
    state.hide_at = mp.get_time() + HIDE_AFTER
    render()
end

local function hide()
    if state.visible then
        state.fad_out = 240
        state.fad_in = 0
        state.visible = false
        -- One frame with the fade out attached, then the overlay clears.
        render()
        state.fad_out = 0
    end
end

-- ----------------------------------------------------------- proof report

local proof_shot = os.getenv("MIVO_BAR_PROOF_SHOT")
local proof_delay = tonumber(os.getenv("MIVO_BAR_PROOF_DELAY") or "6") or 6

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
        if type(v) == "number" or type(v) == "boolean" then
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
    state.fad_in = 0
    state.fad_out = 0
    render()
    local shot = proof_shot
    -- "window" is the only mode that carries the OSD, which is where the
    -- bar lives; it is scaled to the window, not to the video.
    local mode = "window"
    mp.command_native({ "screenshot-to-file", shot, mode })
    local size = file_size(shot)
    if size <= 0 then
        mode = "subtitles"
        mp.command_native({ "screenshot-to-file", shot, mode })
        size = file_size(shot)
    end
    local M = metrics()
    local ok = write_report(shot .. ".json", {
        mpv_version = mp.get_property("mpv-version") or "",
        video_width = mp.get_property_number("width") or 0,
        video_height = mp.get_property_number("height") or 0,
        osd_width = state.w,
        osd_height = state.h,
        frame_width = state.fw,
        frame_height = state.fh,
        tier = M.tier,
        scale = M.s,
        bar_height = M.band,
        bar_top = state.oy + M.fh - M.band,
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
    if state.fw > 0 and state.fh > 0 then
        render()
    end
end

mp.observe_property("osd-dimensions", "native", function(_, v)
    if not v then
        return
    end
    local m = v.margins or {}
    state.w = v.w or 0
    state.h = v.h or 0
    state.ox = m.l or 0
    state.oy = m.t or 0
    state.fw = math.max(0, (v.w or 0) - (m.l or 0) - (m.r or 0))
    state.fh = math.max(0, (v.h or 0) - (m.t or 0) - (m.b or 0))
    render()
end)
mp.observe_property("duration", "number", function(_, v)
    state.duration = v or 0
    request_render()
end)
mp.observe_property("time-pos", "number", function(_, v)
    state.time = v or 0
    request_render()
end)
mp.observe_property("demuxer-cache-time", "number", function(_, v)
    state.cache_time = v or 0
    request_render()
end)
mp.observe_property("pause", "bool", function(_, v)
    state.pause = v and true or false
    if state.pause then show() else state.hide_at = mp.get_time() + HIDE_AFTER end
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
mp.observe_property("aid", "native", function(_, v)
    state.aid = v
    request_render()
end)
mp.observe_property("track-list", "native", function(_, v)
    local count = 0
    if type(v) == "table" then
        for _, tr in ipairs(v) do
            if tr.type == "audio" then count = count + 1 end
        end
    end
    state.aid_count = count
    request_render()
end)
mp.observe_property("speed", "number", function(_, v)
    state.speed = v or 1.0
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
mp.observe_property("chapter-list", "native", function(_, v)
    state.chapters = (type(v) == "table" and #v > 0) and v or nil
    request_render()
end)
mp.observe_property("playlist-pos", "number", function(_, v)
    state.playlist_pos = v or 0
    request_render()
end)
mp.observe_property("playlist-count", "number", function(_, v)
    state.playlist_count = v or 0
    request_render()
end)
mp.observe_property("media-title", "string", function(_, v)
    state.title = v or ""
    request_render()
end)

-- Hit testing reads the same metrics the drawing does.
local function hit_test(px, py)
    local M = metrics()
    local function inside(box, pad)
        pad = pad or 2 * M.s
        return px >= box.x - pad and px <= box.x + box.w + pad
            and py >= Y(M, box.y + box.h) - pad and py <= Y(M, box.y) + pad
    end
    local t = M.track
    if px >= t.x - 4 and px <= t.x + t.w + 4
        and math.abs(py - Y(M, t.y + t.h / 2)) <= math.max(8, t.h) then
        return "track", M
    end
    if inside(M.play_box) then return "play", M end
    if inside(M.back_box) then return "back", M end
    if inside(M.fwd_box) then return "fwd", M end
    if inside(M.vol_box) then return "vol", M end
    if inside({ x = M.vol_rail.x - 6, y = M.vol_rail.y - 6, w = M.vol_rail.w + 12, h = M.vol_rail.h + 12 }) then
        return "volrail", M
    end
    if inside(M.sub_box) then return "sub", M end
    if inside(M.audio_box) then return "audio", M end
    if inside(M.chip_box) then return "speed", M end
    if state.playlist_count > state.playlist_pos + 1 and inside(M.next_box) then return "next", M end
    if inside(M.fs_box) then return "fs", M end
    if py >= Y(M, M.band) then return "bar", M end
    return nil, M
end

local function seek_to_mouse(px, M)
    local t = M.track
    if t.w <= 0 then
        return
    end
    local p = (px - t.x) / t.w
    if p < 0 then p = 0 end
    if p > 1 then p = 1 end
    mp.commandv("seek", string.format("%.4f", p * 100), "absolute-percent")
end

local function set_volume_from_mouse(px, M)
    local vr = M.vol_rail
    if vr.w <= 0 then
        return
    end
    local p = (px - vr.x) / vr.w
    if p < 0 then p = 0 end
    if p > 1 then p = 1 end
    mp.set_property_number("volume", math.floor(p * 100 + 0.5))
end

local SPEEDS = { 1.0, 1.5, 2.0 }
local function cycle_speed()
    local now = state.speed or 1.0
    local idx = 1
    for i, v in ipairs(SPEEDS) do
        if math.abs(v - now) < 0.01 then idx = i end
    end
    local next_speed = SPEEDS[(idx % #SPEEDS) + 1]
    mp.set_property_number("speed", next_speed)
end

local function mouse_pos()
    return mp.get_mouse_pos()
end

mp.set_key_bindings({
    { "mouse_move", function()
        local px, py = mouse_pos()
        local id = hit_test(px, py)
        local was = state.hover
        state.hover = id
        state.in_bar = id ~= nil
        if state.held == "track" then
            local _, M = hit_test(px, py)
            seek_to_mouse(px, M)
        elseif state.held == "volrail" then
            local _, M = hit_test(px, py)
            set_volume_from_mouse(px, M)
        end
        if not state.visible then
            show()
        else
            state.hide_at = mp.get_time() + HIDE_AFTER
        end
        if was ~= id then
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
        local id, M = hit_test(px, py)
        local held = state.held
        state.held = nil
        if id == "play" then
            mp.commandv("cycle", "pause")
        elseif id == "back" then
            mp.commandv("seek", "-10", "relative")
        elseif id == "fwd" then
            mp.commandv("seek", "10", "relative")
        elseif id == "vol" then
            mp.commandv("cycle", "mute")
        elseif id == "volrail" then
            set_volume_from_mouse(px, M)
        elseif id == "sub" then
            mp.commandv("cycle", "sub")
        elseif id == "audio" then
            mp.commandv("cycle", "audio")
        elseif id == "speed" then
            cycle_speed()
        elseif id == "next" then
            mp.commandv("playlist-next")
        elseif id == "fs" then
            mp.commandv("cycle", "fullscreen")
        elseif id == "track" then
            seek_to_mouse(px, M)
            show()
        elseif id == nil and not state.visible then
            mp.commandv("cycle", "pause")
        end
        if held then
            state.held = nil
        end
        render()
    end, function()
        local px, py = mouse_pos()
        local id, M = hit_test(px, py)
        if id == "track" then
            state.held = "track"
            seek_to_mouse(px, M)
            render()
        elseif id == "volrail" then
            state.held = "volrail"
            set_volume_from_mouse(px, M)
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
    -- Park the playhead mid-file so the shot shows the bar in a real state:
    -- progress fill, buffered portion and the chapter ticks all visible.
    local dur = mp.get_property_number("duration") or 0
    if dur > 20 then
        mp.commandv("seek", string.format("%.3f", dur * 0.5), "absolute")
    end
    mp.add_timeout(proof_delay, function()
        local ok, size = take_proof_shot()
        mp.log("info", string.format("mivo bar proof shot=%s ok=%s bytes=%s",
            tostring(proof_shot), tostring(ok), tostring(size)))
    end)
end

mp.register_event("file-loaded", function()
    show()
    arm_proof()
end)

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
