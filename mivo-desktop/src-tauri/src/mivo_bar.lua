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

-- libmpv on Windows ships without `mp.utils`, so the bar cannot lean on it to
-- read what the app sends. A channel that silently drops every message is
-- worse than no channel, so the bar carries its own decoder. Plain Lua 5.2:
-- objects, arrays, strings (with \u escapes, surrogate pairs included),
-- numbers, true/false/null.
local function json_decode(text)
    local pos = 1
    local function fail(why)
        error(why .. " at " .. pos, 0)
    end
    local function skip()
        local _, e = text:find("^[ \t\r\n]*", pos)
        pos = (e or (pos - 1)) + 1
    end
    local function utf8_char(cp)
        if cp < 0x80 then
            return string.char(cp)
        elseif cp < 0x800 then
            return string.char(0xC0 + math.floor(cp / 0x40), 0x80 + cp % 0x40)
        elseif cp < 0x10000 then
            return string.char(0xE0 + math.floor(cp / 0x1000),
                0x80 + math.floor(cp / 0x40) % 0x40, 0x80 + cp % 0x40)
        end
        return string.char(0xF0 + math.floor(cp / 0x40000),
            0x80 + math.floor(cp / 0x1000) % 0x40,
            0x80 + math.floor(cp / 0x40) % 0x40, 0x80 + cp % 0x40)
    end
    local parse_value
    local function parse_string()
        pos = pos + 1
        local out = {}
        while true do
            local c = text:sub(pos, pos)
            if c == "" then
                fail("unterminated string")
            end
            if c == '"' then
                pos = pos + 1
                return table.concat(out)
            end
            if c == "\\" then
                local e = text:sub(pos + 1, pos + 1)
                local simple = { b = "\b", f = "\f", n = "\n", r = "\r", t = "\t",
                    ['"'] = '"', ["\\"] = "\\", ["/"] = "/" }
                if simple[e] then
                    out[#out + 1] = simple[e]
                    pos = pos + 2
                elseif e == "u" then
                    local cp = tonumber(text:sub(pos + 2, pos + 5), 16) or 0xFFFD
                    pos = pos + 6
                    if cp >= 0xD800 and cp <= 0xDBFF and text:sub(pos, pos + 1) == "\\u" then
                        local lo = tonumber(text:sub(pos + 2, pos + 5), 16)
                        if lo and lo >= 0xDC00 and lo <= 0xDFFF then
                            cp = 0x10000 + (cp - 0xD800) * 0x400 + (lo - 0xDC00)
                            pos = pos + 6
                        end
                    end
                    out[#out + 1] = utf8_char(cp)
                else
                    fail("bad escape")
                end
            else
                local j = text:find('[\\"]', pos)
                if not j then
                    fail("unterminated string")
                end
                out[#out + 1] = text:sub(pos, j - 1)
                pos = j
            end
        end
    end
    local function parse_number()
        local _, e = text:find("^-?%d+%.?%d*[eE]?[-+]?%d*", pos)
        if not e then
            fail("bad number")
        end
        local n = tonumber(text:sub(pos, e))
        pos = e + 1
        return n
    end
    local function parse_array()
        pos = pos + 1
        local arr = {}
        skip()
        if text:sub(pos, pos) == "]" then
            pos = pos + 1
            return arr
        end
        while true do
            arr[#arr + 1] = parse_value()
            skip()
            local c = text:sub(pos, pos)
            pos = pos + 1
            if c == "]" then
                return arr
            end
            if c ~= "," then
                fail("bad array")
            end
        end
    end
    local function parse_object()
        pos = pos + 1
        local obj = {}
        skip()
        if text:sub(pos, pos) == "}" then
            pos = pos + 1
            return obj
        end
        while true do
            skip()
            if text:sub(pos, pos) ~= '"' then
                fail("bad key")
            end
            local k = parse_string()
            skip()
            if text:sub(pos, pos) ~= ":" then
                fail("missing colon")
            end
            pos = pos + 1
            obj[k] = parse_value()
            skip()
            local c = text:sub(pos, pos)
            pos = pos + 1
            if c == "}" then
                return obj
            end
            if c ~= "," then
                fail("bad object")
            end
        end
    end
    parse_value = function()
        skip()
        local c = text:sub(pos, pos)
        if c == "{" then return parse_object() end
        if c == "[" then return parse_array() end
        if c == '"' then return parse_string() end
        if c == "t" and text:sub(pos, pos + 3) == "true" then pos = pos + 4; return true end
        if c == "f" and text:sub(pos, pos + 4) == "false" then pos = pos + 5; return false end
        if c == "n" and text:sub(pos, pos + 3) == "null" then pos = pos + 4; return nil end
        return parse_number()
    end
    local value = parse_value()
    skip()
    if pos <= #text then
        fail("trailing text")
    end
    return value
end

-- Read one message from the app. A message the bar cannot read is logged and
-- dropped rather than taking the render loop down with it.
local function decode(text)
    if type(text) ~= "string" then
        return nil
    end
    local ok, v = pcall(json_decode, text)
    if not ok then
        mp.log("error", "mivo bar: could not read a message from the app: " .. tostring(v))
        return nil
    end
    return v
end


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
local F_ARABIC = "Mivo Arabic"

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
    sid = nil,
    tracks = { sub = {}, audio = {} },
    sub_delay = 0,
    sub_scale = 1,
    panel = nil,
    panel_kind = nil,
    panel_hits = nil,
    panel_box = nil,
    hover_panel = nil,
    qualities = nil,
    quality_cur = nil,
    quality_label = nil,
    audio_delay = 0,
    hwdec = "auto",
    loop_file = "no",
    loop_playlist = "no",
    sleep_min = nil,
    sleep_timer = nil,
    stats = false,
    sub_bg = "soft",
    sub_lang = nil,
    boost = false,
    rtl = false,
    blits = {},
    stat = {},
    upnext = nil,
    buffering = false,
    episodes = {},
    hover_ep = nil,
    error = nil,
    error_hits = nil,
    buffer_phase = 0,
    sleep_at = nil,
    sleep_eof = false,
}

local osd = mp.create_osd_overlay("ass-events")

-- The More button's modified dot: anything inside the sheet that is not at
-- its default. At tier C the sheet is the only route to speed, so the dot is
-- the only cue that playback is not at 1.0x.
local function modified()
    if math.abs((state.speed or 1) - 1) > 0.01 then return true end
    if state.quality_cur and state.quality_cur ~= "auto" then return true end
    if (state.loop_file or "no") ~= "no" or (state.loop_playlist or "no") ~= "no" then return true end
    if state.sleep_min then return true end
    if state.stats then return true end
    return false
end



-- ---------------------------------------------------------------- helpers

local function round(v)
    return math.floor(v + 0.5)
end

-- Bidi moves a leading "-" to the end of an Arabic run ("43:06-"). A
-- left-to-right mark on each side pins it: the sign stays first in both
-- languages. Anything that starts with a sign goes through here.
local function ltr(text)
    if text:sub(1, 1) == "-" or text:sub(1, 1) == "+" then
        return "\226\128\142" .. text .. "\226\128\142"
    end
    return text
end

-- A short Latin run inside an Arabic line reorders unless it is isolated:
-- "S1 E2 - 48 min" comes back as "48 - E2 S1" without it. LRI ... PDI.
local function isolate(text)
    if type(text) ~= "string" or text == "" then
        return text
    end
    return "\226\129\166" .. text .. "\226\129\169"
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

-- Right-aligned text: x is the box's right edge, y its top (an9).
local function label_right(x, y, size, family, weight, color, alpha, tracking, text)
    local body, a = split_color(color, alpha)
    return string.format(
        "{\\an9\\pos(%d,%d)%s\\p0\\bord0\\shad0\\fn%s\\fs%d\\b%d\\1c%s\\1a&H%s&\\fsp%s}%s",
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
        -- The episode pair takes a slot of its own: prev sits one step (48)
        -- left of next, and everything left of it moves with it. The More
        -- button rides the cluster instead of a fixed x, so it cannot be
        -- overrun when the cluster grows.
        right = { sub = -330, audio = -282, chip = -234, prev = -186, next = -138, fs = -90 },
        more = { x = -378, size = 44, dot = 4.2, dot_gap = 4.8 },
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
        right = { sub = -294, audio = -250, chip = -206, prev = -162, next = -120, fs = -76 },
        more = { x = -342, size = 40, dot = 3.8, dot_gap = 4.4 },
    },
    C = {
        side = 28, ctrl = 40, icon = 34, gap = 3, bottom = 18, rail_row = 16,
        track_h = 4, knob = 12, title = 18, time = 10.5, chip = 0,
        chip_w = 0, rail_gap = 10, vol_rail_w = 64, vol_gap = 2,
        vol_rail_h = 4, vol_knob = 10, top_inset = 22, scrim = 260,
        top_h = 92, play_glyph = 24, icon_glyph = 18, time_box = 36,
        time_h = 15, title_x = 46, back_title_gap = 12, has_chip = false,
        has_next = false, chap_h = 9,
        -- 3 px inside the cluster including after the disc (it ends at 68),
        -- then 2 px before the volume rail: the designer's corrected sheet.
        left = { play = 28, back = 71, fwd = 108, vol = 145, vol_rail = 181 },
        -- Tier C drops the speed chip and the next-episode button; both stay
        -- reachable from the panel and the keys, and nothing replaces them.
        right = { sub = -136, audio = -99, fs = -62 },
        more = { x = -173, size = 34, dot = 3.2, dot_gap = 3.8 },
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
        -- Reading order decides which is which: in English the previous
        -- episode sits left of the next one, in Arabic it sits right.
        local a, b = T.right.prev, T.right.next
        if state.rtl then a, b = b, a end
        M.prev_box = right_box(a, M.icon, M.icon, y_icon)
        M.next_box = right_box(b, M.icon, M.icon, y_icon)
    end
    if M.has_chip then
        M.chip_box = right_box(T.right.chip, M.chip_w, M.icon, M.ctrl_row_bottom)
    end
    M.audio_box = right_box(T.right.audio, M.icon, M.icon, y_icon)
    M.sub_box = right_box(T.right.sub, M.icon, M.icon, y_icon)
    local more_w = px(T.more.size)
    local more_x = T.more.x < 0 and (frame_right + px(T.more.x)) or (M.left + px(T.more.x))
    M.more_box = { x = more_x, y = M.ctrl_row_bottom + (M.ctrl - more_w) / 2, w = more_w, h = more_w }
    M.more_dot = px(T.more.dot)
    M.more_dot_gap = px(T.more.dot_gap)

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

-- Advance widths from the shipped Mivo Text Bold, in 1/1000 em, three
-- hex digits per character in this order. Precomputed because libass
-- cannot measure text: chips, truncation and the meta column need it.
local ADV_CHARS = " ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.,:;!?/()[]{}%+-_=<>&@#'|~$^"
local ADV_PACKED = "0c829e2772e22bc24920c2dc2d21181f42872163572ce2ee27e2ee29429225e2d02803d029026429824026824026925a17a26827211812021a11838327226a26826918f21e1b127222932222a2302162921b625424626024a26e21626426e1301301561581682291b11c51c51a81a81c11c138423c1a42942ee27e27e29c3923a410412c2cc2742a8"
-- The Latin table above is Mivo Text. Arabic has its own font with its own
-- advances, so a multi-byte character cannot be guessed at 0.56 em: this is
-- the Arabic block U+0600..U+06FF measured from MivoArabic-Regular.ttf, in
-- the same 1/1000 em units, 000 for a codepoint the font does not carry.
local ARABIC_PACKED = "0000000000000000000000000000000000000e60e80000000000000000000000000000000000000000ff0000000001c100022911911922c11938f11932325432332324d24d24d1e71e71171173e73e73e73e730830822d22d0000000000000000fa3e736d3212a327d2a325422c38f38f0000000000000000000000000000000000000000000000000000000000000001081412152b91d22ae1ed27827821323b0e80c41a332336d00011900000000000000000000032300000000000032300000000000000000000024d0001e70000000000000000000000001170000000000000000001170000000000000000000000003e70000003e70000000000003270000000000000003270000000000000000000000000000002a300000000031900000025425425400000000000000000000000038f0000000000000002e02e017d0000000000000000000000000000000000000000000000000000000000000000000000000000000001081412152b92ab2371e1278278213000000000000000000"

local function arabic_adv(cp)
    local i = (cp - 0x600) * 3 + 1
    if i < 1 or i + 2 > #ARABIC_PACKED then
        return nil
    end
    local v = tonumber(ARABIC_PACKED:sub(i, i + 2), 16)
    if not v or v == 0 then
        return nil
    end
    return v
end

local ADV = {}
for i = 1, #ADV_CHARS do
    ADV[ADV_CHARS:sub(i, i)] = tonumber(ADV_PACKED:sub((i - 1) * 3 + 1, i * 3), 16) or 600
end

-- Width by character, not by byte: an Arabic label is multi-byte, and
-- counting bytes made a 12 px Arabic pill three times too wide.
local function utf8_chars(text)
    local chars = {}
    local i = 1
    while i <= #text do
        local b = text:byte(i) or 0
        local len = 1
        if b >= 0xF0 then
            len = 4
        elseif b >= 0xE0 then
            len = 3
        elseif b >= 0xC0 then
            len = 2
        end
        chars[#chars + 1] = text:sub(i, i + len - 1)
        i = i + len
    end
    return chars
end

local function utf8_cp(ch)
    local b = ch:byte(1) or 0
    if b < 0x80 then
        return b
    elseif b >= 0xF0 then
        return ((b - 0xF0) * 0x40000) + ((ch:byte(2) - 0x80) * 0x1000)
            + ((ch:byte(3) - 0x80) * 0x40) + (ch:byte(4) - 0x80)
    elseif b >= 0xE0 then
        return ((b - 0xE0) * 0x1000) + ((ch:byte(2) - 0x80) * 0x40) + (ch:byte(3) - 0x80)
    end
    return ((b - 0xC0) * 0x40) + (ch:byte(2) - 0x80)
end

-- Text fitting state: the non-ASCII punctuation the bar draws itself (the en
-- dash a range is written with, the ellipsis a truncated label ends with, in
-- the same 1/1000 em units as the table above, so neither falls to the 560
-- default), and the 0.06 em meta tracking, which is Latin only because
-- tracking breaks Arabic joining and invalidates every Arabic width.
local TXT = {
    ell = "\226\128\166",
    track = 0.66,
    extra = { [0x2013] = 556, [0x2026] = 1000, [0x00D7] = 584, [0x00A0] = 260 },
}

local function text_width(text, size)
    local total = 0
    for _, ch in ipairs(utf8_chars(text)) do
        local cp = utf8_cp(ch)
        local adv
        if cp == 0x200E or cp == 0x200F or (cp >= 0x202A and cp <= 0x202E)
            or (cp >= 0x2066 and cp <= 0x2069) then
            adv = 0
        else
            adv = ADV[ch] or TXT.extra[cp] or arabic_adv(cp) or 560
        end
        total = total + adv
    end
    return total / 1000 * size
end

-- 9. Text fitting: a label is one line and it ends in U+2026 rather than
-- running under the value it sits beside. Widths come from the tables above,
-- never from a guess at 0.56 em.
TXT.fit = function(text, size, max_w)
    if type(text) ~= "string" or text == "" or max_w <= 0 then
        return ""
    end
    if text_width(text, size) <= max_w then
        return text
    end
    local out = ""
    for _, ch in ipairs(utf8_chars(text)) do
        if text_width(out .. ch .. TXT.ell, size) > max_w then
            break
        end
        out = out .. ch
    end
    return out .. TXT.ell
end

-- Any string that leaves Latin needs the Arabic face: Mivo Text, Text Bold
-- and Text Black carry no Arabic codepoint at all, and a missing glyph in the
-- overlay is a tofu box, not a fallback.
local function has_arabic(text)
    if type(text) ~= "string" then
        return false
    end
    for _, ch in ipairs(utf8_chars(text)) do
        local cp = utf8_cp(ch)
        -- Bidi controls are not letters: an isolated Latin run carries LRI and
        -- PDI and is still Latin.
        -- The Arabic blocks only. A bare "above U+0600" test also catches every
        -- typographic punctuation mark, and an en dash in "S\226\128\147XL" then
        -- sent a Latin range to the Arabic face and dropped its tracking.
        if (cp >= 0x0600 and cp <= 0x06FF) or (cp >= 0x0750 and cp <= 0x077F)
            or (cp >= 0x08A0 and cp <= 0x08FF) or (cp >= 0xFB50 and cp <= 0xFDFF)
            or (cp >= 0xFE70 and cp <= 0xFEFF) then
            return true
        end
    end
    return false
end

local function font_for(text, latin)
    return has_arabic(text) and F_ARABIC or latin
end

-- 9.2 A value inside an Arabic panel is a Latin run (a resolution, a size,
-- a speed) and every mixed run scrambles without an isolate: 3840 x 2160 came
-- back as 2160 x 3840. Arabic values are left alone.
local function value_text(text)
    if not state.rtl or type(text) ~= "string" or text == "" or has_arabic(text) then
        return text
    end
    return isolate(text)
end

-- The four things the sheet keeps as images, because they sit above all
-- text: the check, the X, the slider knob and the More icons. Raw RGBA,
-- base64, written beside the script at load and blitted with overlay-add
-- (mpv composites those above the ASS layer, which is exactly why the
-- panel chrome cannot be one).
local ASSETS = {
    check = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAQICAAABAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAQEEBAAAAAA1LJigJB5rcgAAAAABAQMDAAAAAAAAAAAAAAEBAAABAQAAAAAAAAAAAAAAAAAAAAABAQQEAAAAACUfbHJZSv//FRE9QQAAAQEBAQICAAAAAAAAAAAAAAAAAAAAAAAAAQEAAAAAAAAAAAEBBAQAAAAAIBtfZFpL//8dGFddAAAAAAEBAgIAAAAAAAAAAAAAAAADAggIAwIICgAAAAABAQMDAQEEBAAAAAAVET1CWkr//yAbX2QAAAAAAQEEBAAAAAAAAAAAAQEDBAAAAAArJH2FST3S2wMDCw0AAAAAAAAAAA8MLTFWSPf/KiN7ggAAAAACAQUFAAAAAAAAAAAAAAAAAAABAQEBAgIJBxocRjvL00s+1doLCSEkCgkeIVRH8fozK5eeAAAAAAEBBAUAAAEBAAAAAAAAAAAAAAAAAAAAAAAAAQEAAAAAAwIICjkuoqdOQefxTD7e4zwxrLQAAAAAAQEDAwAAAQEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAICAAAAAAAAAAAzKpefQzfDygQEDQ4BAQICAAACAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAQAAAQEAAAAAAAAAAAAAAAAAAAEBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAAAAAAAAAQEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    x_dim = "AAAAAAAAAAAAAAAAAQEBAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAQEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQEBAQAAAAAAAAAAAAAAAAAAAAABAQEBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwMDAwoKCgsAAAAAAQEBAQAAAAAAAAAAAQEBAQAAAAAFBQUFCAgICQAAAAAAAAAAAQEBAQAAAAANDQ0NZmZobh0dHR4AAAAAAgICAgEBAQEAAAAACQkJCWVlZ20jIyMlAAAAAAICAgIAAAAAAQEBAQAAAAAeHh8gbm5wdxwcHR4AAAAAAAAAAAgICAlnZ2luNzc4OwAAAAABAQEBAAAAAAAAAAAAAAAAAQEBAQAAAAAcHB0ecHByeBsbHB0FBQUFaWlrcTc3ODsAAAAAAQEBAgAAAAAAAAAAAAAAAAAAAAAAAAAAAgICAgAAAAAcHBwdYGBhZ2JiZGoxMTI1AAAAAAICAgMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAQEBAAAAAAQEBARjY2RqdXV3fhUVFRcAAAAAAgICAgAAAAAAAAAAAAAAAAAAAAAAAAAAAQEBAQAAAAAICAgJaWlrcTExMjUXFxcYcXFyeR0dHR4AAAAAAgICAgAAAAAAAAAAAAAAAAEBAQEAAAAACQkJCWdnaW43Nzg7AAAAAAAAAAAdHR0ebm5wdx0dHR4AAAAAAQEBAQAAAAABAQEBAQEBAQoKCgplZWZsNzc4OwAAAAACAgICAgICAgAAAAAdHR0ebm5wdhsbGx0AAAAAAQEBAQAAAAAAAAAACAgICCIiIiQAAAAAAgICAgAAAAAAAAAAAgICAgAAAAAYGBkaExMTFAAAAAABAQEBAAAAAAAAAAAAAAAAAAAAAAEBAQEAAAAAAAAAAAAAAAAAAAAAAQEBAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAQEBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQEBAQEBAQEAAAAAAAAAAA==",
    x_ivory = "AAAAAAAAAAAAAAAAAQEBAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAQEBAQEBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgICAgAAAAAAAAAAAAAAAAAAAAABAQEBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABgYGBxQUFBUAAAAAAgICAwAAAAAAAAAAAgICAgAAAAAKCgoKEBAQEQAAAAABAQEBAQEBAQEBAQEZGRkbzMzQ2zk5OT0AAAAABAQEBAICAgIAAAAAEREREsrKztlEREZKAAAAAAMDAwMAAAAAAgICAgAAAAA8PD1A3Nzg7Tg4OTwAAAAAAAAAABAQEBHMzNHcbm5wdgAAAAACAgICAAAAAAAAAAAAAAAAAgICAgAAAAA4ODk93t7j7zY2NzoKCgoK0NDV4G5ub3UAAAAAAwMDAwAAAAAAAAAAAAAAAAAAAAAAAAAABAQEBAAAAAA3Nzg7v7/DzcTEyM9jY2RqAAAAAAQEBAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAgICAAAAAAgICQnGxsjU6ens9ioqKy0AAAAABAQEBAAAAAAAAAAAAAAAAAAAAAAAAAAAAgICAgAAAAAQEBES0NDV4WJiZGktLS4w4eHk8Tk5OT0AAAAABAQEBAAAAAAAAAAAAAAAAAEBAQEAAAAAERESE8zM0dxtbW91AAAAAAAAAAA5OTo93Nzg7Tk5OT0AAAAAAgICAgAAAAABAQEBAgICAhMTExTJyc3Ybm5vdgAAAAAEBAQEBAQEBAAAAAA5OTk929vg7DY2NzoBAQEBAgICAgEBAQEAAAAADw8PEENDREgAAAAAAwMDAwAAAAAAAAAABAQEBAAAAAAxMTE0JiYnKQAAAAABAQEBAAAAAAAAAAAAAAAAAAAAAAICAgIAAAAAAAAAAAAAAAAAAAAAAgICAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAQEDAwMDAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgICAgEBAQEAAAAAAAAAAA==",
    knob = "AAAAAAAAAAABAQEBAQEBAQAAAAAAAAAAEBAQEBISEhIAAAAAAAAAAAAAAAACAgICAAAAAAAAAAAAAAAAAQEBAQAAAAAAAAAAYGBgYLm5ubnm5ubm6enp6cbGxsZ+fn5+Dw8PDwAAAAACAgICAAAAAAEBAQEBAQEBFBQUFLm5ubn////////////////////////////////a2traNjY2NgAAAAACAgICAwMDAwICAgK7u7u7//////r6+vr8/Pz8/v7+/v7+/v79/f39+vr6+v/////q6urqFxcXFwEBAQEAAAAAX19fX//////5+fn5////////////////////////////////+vr6+v////+dnZ2dAAAAAAEBAQG+vr6+/v7+/vz8/Pz////////////////////////////////+/v7+/v7+/u7u7u4UFBQUEREREefn5+f//////v7+/v/////////////////////////////////////+/v7+/f39/UJCQkITExMT6+vr7f/////+/v7+//////////////////////////////////////7+/v7/////SUlJSQUFBQXKysrK/v7+/vz8/Pz////////////////////////////////+/v7+/v7+/vT09PQgICAgAAAAAH5+foT/////+fn5+/////////////////////////////////r6+vz/////vLy8vAICAgIBAQEBDw8PGd3d3e//////+fn5+/7+/v////////////7+/v/6+vr8/Pz8/P39/f0xMTExAAAAAAICAgMAAAAANTU1WObm5v7///////////7+/v7+/v7+///////////9/f3/ZmZmcgAAAAADAwMDAAAAAAICAgIAAAAAGRkZSZqamszn5+f7///////////v7+/+t7e31zY2NlgAAAAAAwMDAwAAAAAAAAAAAAAAAAICAgIAAAAAAAAAEBMTE1dCQkKIRUVFih8fH10AAAASAAAAAAICAgIAAAAAAAAAAA==",
    i_speed = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAQEBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAQECAgICAAAAAAAAAAAAAAAAAgICAgEBAQIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAQECAAAAAAAAAAAAAAAACAgICQMDAwMAAAAAAAAAAAEBAQEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQEBAQAAAAARERITVVVWWnh4eoGFhYiPfn6Ah2FhYmciIiMkAAAAAAEBAQEAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAQEAAAAAMDAxNImJi5KEhIaNVlZXXERERUlNTU5Tenp8goyMjpZJSUpOAAABAQEBAQEAAAAAAAAAAAAAAAACAgICAAAAACEhIiORkZKbWlpcYQsLCwsAAAAAAAAAAAAAAAAAAAAAXl5gZZiYmqI/P0FEAAAAAAICAgIAAAAAAQEBAQEBAQEEBAQFdXV3fW5ucHUAAAAAAAAAAAMDAwMCAgICAAAAAENDQ0eBgYOKbm5vdYaGiI4WFhYXAAAAAAEBAQICAgICAAAAACEhIiSRkZKbIiIjJQEBAQEDAwMDAQEBAQMDAwNSUlNXlpaZoTg4OTsKCgoKh4eJkEZGR0sAAAAAAgICAwICAgMAAAAAQkJDR4SEho0HBwcIAAAAAAICAgICAgICYGBhZ42Nj5cwMDEzAAAAAAAAAABqamtxZmZobQAAAAABAQEBAgICAwAAAABGRkdLgoKEiwMDAwQAAAAAAgICAgAAAAAwMDE0ICAhIgAAAAAEBAQEAAAAAGVlZ21ra21yAAAAAAEBAQECAgICAAAAACoqKy6QkJKaHx8gIgAAAAACAgICAAAAAAAAAAAAAAAAAgICAgAAAAAICAgJgoKEi09PUVUAAAAAAgICAwEBAQEAAAAACgoKC3p6fIIsLC0vAAAAAAICAgIAAAAAAQEBAQEBAQEBAQEBAAAAABYWFxiAgIGIIyMkJgAAAAACAgICAAAAAAAAAAAAAAAACQkJCgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgICAgCAgICAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAQEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAQEBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==",
    i_list = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIDAQEBAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAQEBAAAAAAUFBQVAQEBERUVGSUNDREhEREVIRERFSERERUhEREVIRERFSERERUhDQ0RIR0dISxISEhMAAAAAAQEBAQEBAQEAAAAACQkJCX19foWHh4mQhISGjYWFh46FhYeOhYWHjoWFh46FhYeOhYWHjoSEho2Li4yUIyMjJQAAAAACAgICAAAAAAAAAAAAAAAABAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQBAQEBAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAEBAQEAAAAAAAAAAAEBAQEAAAAACQkJCX19foWHh4mQhISGjYWFh46FhYeOhYWHjoWFh46FhYeOhYWHjoSEho2Li4yUIyMjJQAAAAACAgICAQEBAQAAAAAFBQUFQkJCRkdHSExFRUdKRkZHS0ZGR0tGRkdLRkZHS0ZGR0tGRkdLRUVHSklJSk4SEhITAAAAAAEBAQEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAQEAAAAABQUFBUJCQkZHR0hMRUVHSkZGR0tGRkdLRkZHS0ZGR0tGRkdLRkZHS0VFR0pJSUpOEhISEwAAAAABAQEBAQEBAQAAAAAJCQkJfHx9hIWFiI+Dg4WMhISGjYSEho2EhIaNhISGjYSEho2EhIaNg4OFjIqKjJQiIiIkAAAAAAICAgIAAAAAAAAAAAAAAAAGBgYGBgYGBwYGBgcGBgYHBgYGBwYGBgcGBgYHBgYGBwYGBgcGBgYHBwcHBwICAgIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==",
    i_speaker = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAQEBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQEBAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAQEAAAAAGRkZGwEBAQEAAAAAAAAAAAICAgIBAQEBAAAAAAAAAAAAAAAAAAAAAAAAAAABAQEBAQEBAQEBAQEDAwMDAAAAADs7Oz5nZ2luAAAAAAEBAQEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAyMjM1kZGSm2JiY2gAAAAAAQEBAQgICAleXl9kGhobHAAAAAABAQECAAAAAAAAAAABAQEBCAgICAoKCgsJCQkJNTU2OYiIipKKioyTYGBiZwAAAAACAgMDBQUFBWhoaW9qamxxAAAAAAEBAQEBAQEBAAAAAAgICAhzc3R6fHx+hXp6e4KFhYiPgoKEi4mJi5NhYWNoAAAAAAMDAwMAAAAAGBgYGoeHipEUFBQWAAAAAAEBAQEAAAAACQkJCXx8fYSFhYiPg4OFjIGBg4qBgYOJioqMlGFhY2gAAAAAAgICAgAAAAAFBQUGgICBiSYmKCoAAAAAAQEBAQAAAAAJCQkJgICBiIqKjJSHh4iRiYmLkoCAgYmKioyUYWFjaAAAAAADAwMDAAAAABAQEBGFhYiPGxscHQAAAAAAAAAAAAAAAAICAgIgICAiIyMkJiEhIiRRUVJWioqOlYiIipFhYWNoAAAAAAMDAwMBAQECTk5QVHh4eoECAgICAQEBAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABOTk9TlJSXn19fYWYAAAAAAQEBAQoKCwx3d3l/Li4uMQAAAAACAgICAAAAAAAAAAAAAAAAAQEBAgEBAgICAgICAgICAgAAAABXV1lda2ttcwAAAAABAQEBAAAAAAMDAwMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAQEBAQEBAQAAAAAvLzAzAQEBAQAAAAAAAAAAAAAAAAEBAQEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQEBAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==",
    i_caption = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAQECAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgMBAQECAAAAAAAAAAAAAAAAAAAAAAAAAAABAQEBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAQEBAAAAAAAAAAAAAAAAAQEBAQAAAAASEhMURERFSERERUhDQ0RIRERFSERERUhEREVIRERFSENDREhHR0hLIiIiJAAAAAABAQEBAAAAAAEBAQEAAAAAFRUVFn5+gIaKioyThISGjYWFh46EhIaNhISGjYSEho2EhIeOhISGjYWFh4+MjI2VLS0uMAAAAAACAgICAgICAwAAAABEREVIiYmMkxAQEBEGBgYHBwcHCAYGBgcGBgYHBgYGBwYGBwcHBwcIBwcHB3BwcnhpaWtwAAAAAAEBAQECAgIDAAAAAERERUmDg4WMAwMDBAAAAAABAQEBAAAAAAAAAAAAAAAAAAAAAAEBAQEAAAAAZmZobmlpa3AAAAAAAQEBAQICAgMAAAAARERFSYSEho0GBgYHAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABpaWtxaWlrcAAAAAABAQEBAgICAwAAAABEREVIgoKEiwsLCww/P0BDRkZHS0lJSk4ODg4OHx8gIUpKS09ISElNDw8PEGRkZmtpaWtwAAAAAAEBAQECAgIDAAAAAEhISUyDg4WMCgoKC3JydHl/f4GIhYWHjhEREREzMzQ3h4eIkYKChIsUFBQVYWFjaG5ub3YAAAAAAQEBAQICAgIAAAAAIyMjJYqKjZVwcHJ4bm5vdW9vcXdvb3F3amprcWtrbXNvb3F3b29xdmpqbHKOjpCYQkJDRgAAAAACAgICAAAAAAEBAQEAAAAALCwtL2lpanBmZmhtZmZnbWZmaG1oaGpvZ2dpb2ZmaG1lZWdsa2ttc0FBQkYAAAAAAQEBAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAICAgIBAQECAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQECAgICAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==",
    i_screen = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAQECAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgEBAQEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAQEAAAAAAQEBAQAAAAAJCQkKQ0NER0RERUhDQ0RIRERFSERERUhEREVIRERFSERERUhEREVIQ0NESEdHSEwZGRkbAAAAAAEBAQEBAQEBBAQEBGdnaG6OjpCXg4OFjISEho6EhIaNhISGjYSEho2EhIaNhISGjYWFh46CgoaNiYmLk35+gIcSEhMUAAAAAQAAAAAHBwcIiIiKkUZGR0oGBgYHCAgICQYGBgcGBgYHBgYGBwYGBgcGBgYHCAgICQYGBgcjIyQnkZGUmyIiIyUAAAAAAAAAAAYGBgeEhIaNQ0NERwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB4eHyGOjpGYHx8fIQAAAAAAAAAABgYGB4WFh45EREVIAQEBAQMDAwMBAQEBAQEBAQEBAQEBAQEBAQEBAQMDAwMBAQEBICAhI4+PkpkgICAiAAAAAAAAAAAGBgYHhYWHjkRERUgAAAAAAgICAgAAAAAAAAAAAAAAAAAAAAAAAAAAAgICAgAAAAAgICEjj4+SmSAgICIAAAAAAAAAAAYGBgeEhIaNRUVGSQEBAQEDAwMDAQEBAQEBAQEBAQEBAQEBAQEBAQEDAwMDAQEBASEhIiSPj5KZICAgIgAAAAAAAAAABgYGB4eHiZA/P0BDAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGhobHI+PkpkhISEkAAAAAAAAAAEFBQUGeXl7gX5+gIZnZ2lvaWlrcGlpanBpaWtwaWlrcGlpa3BpaWtwaWlrcGhoam9ycnN6ioqOlRoaGhsAAAAAAQEBAQAAAAAcHBwdZ2dobmhoam9oaGpvZ2dpbmZmaG1mZmhtZmZobWdnaG5oaGpwZ2dpbmxsbnQyMjM1AAAAAAEBAQEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQEBAQEBAQIDAwMDAQEBAURERUiPj5KbgoKEi42NjphkZGZrAQEBAQICAgIBAQEBAQEBAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAQEAAAAAIiIiJEhISU1BQUJFRkZHSzExMjUAAAAAAQEBAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==",
    i_bars = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAQEBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQUFBQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAQEBAgICAk9PUFR8fH6EGhoaHAAAAAABAQEBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQEBAQAAAAAICAkJfX1/h5OTlZ1FRUZJAAAAAAICAgIAAAAAAQEBAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAQEBAAAAAAgICQl3d3mAjo6QmEBAQkUAAAAAAAAAAAUFBQUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAQEBCAgJCXh4eoGPj5GZQUFDRgAAAABRUVJWfHx+hBoaGhwAAAAAAQEBAQAAAAAAAAAAAAAAAAAAAAAAAAAABgYGBgAAAAAJCQoKeHh6gZCQkpo/P0BDAAAAAICAgYmTk5WdRUVGSQAAAAACAgICAAAAAAAAAAABAQEBAgICAk9PUFR9fX6FGBgZGgQEBAV6enuCkJCSmj8/QEMAAAAAenp7go6OkJhAQEFEAAAAAAICAgIAAAAAAQEBAQAAAAAJCQkJfX1/h5OTlp5DQ0RHAAAAAHt7fIOQkJKaPz9AQwAAAAB7e3yDj4+RmUFBQkUAAAAAAgICAgAAAAABAQEBAAAAAAkJCQl2dnh/j4+RmT09PkEAAAAAenp7gpCQkpo+Pj9CAAAAAHp6e4KPj5GZQEBBRAAAAAACAgICAAAAAAEBAQEAAAAACgoKCnt7fYWQkJKaQ0NERwAAAAB/f4CHkJCSmkNDREcAAAAAf3+Ah4+PkZlFRUZJAAAAAAICAgIAAAAAAQEBAQEBAQEFBQUFZWVnbJCQkpopKSosAAAAAGdnaG6QkJKaKSkqLAAAAABnZ2huj4+RmSkpKiwAAAAAAgICAgAAAAAAAAAAAQEBAQAAAAAJCQkKHBwcHgAAAAAAAAAACQkJChwcHB4AAAAAAAAAAAkJCQocHBweAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQEBAQAAAAAAAAAAAAAAAAEBAQEAAAAAAAAAAAAAAAABAQEBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQEBAQEBAQEAAAAAAAAAAAEBAQEBAQEBAAAAAAAAAAABAQEBAQEBAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==",
    i_loop = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAQEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQEBAQEBAQEAAAAAAAAAAAEBAQEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAgICAQEBAQAAAAAAAAAAAAAAAAkJCQkYGBgaAAAAAAEBAQEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAQEBAAAAAAAAAAAAAAAAAwMDAwgICAkFBQUFAwMEBHx8foU4ODk8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAQEBNDQ0N2hoaW99fX+FhYWIj4KChItra21zgICBiYuLjJRQUFJWCwsLDAEBAQEAAAAAAAAAAAEBAQEAAAAAGxscHXZ2eH6MjI6VcHByeE1NT1NEREVIR0dITGdnaW6EhIaNiYmLk4WFh48vLy8yAAAAAAEBAQIBAQEBAQEBAQUFBQV5eXuBd3d5fxsbHB0AAAAAAAAAAAAAAAAAAAAABAQEBGtrbXNkZGVqgYGDihAQEBEAAAAAAQEBAQAAAAABAQEBAQEBARsbHB0NDQ0OAAAAAAEBAQECAgICAgICAwICAgIGBgYGBwcICAICAgIhISEjAQECAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAQEBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAQEBAQEBAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAQEAAAAAAQEBAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==",
    i_moon = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQEBAQICAgIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQEBAQEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAQEAAAAAAAAAABQUFRY4ODk8DQ0NDQAAAAABAQEBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAQEBAAAAAAcHBwdMTE1RjIyOlVpaW2ADAwMEAQEBAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQEBAQEBAQEHBwcHaGhqb5GRkpt5eXyCBQUGBgAAAAABAQEBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAgICAAAAAExMTVGNjY+Xh4eIkVdXWV0AAAAAAQEBAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQEBAQAAAAATExIThISFjIGBgYmNjY+WQUFCRAAAAAACAgICAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAgIDAAAAADQ0NDeMjI6Vf3+Ah42Nj5ZEREVIAAAAAAICAgIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAICAgMAAAAARUVGSo2Nj5d/f4GIioqMlF9fYWYAAAAAAQEBAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgICAwAAAAA7Ozs+jIyOloGBg4qEhIaNgoKDihMTExQAAAAAAgICAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAgICAAAAABsbGxyIiIqRgoKEi4GBg4qJiYuTaGhpbgAAAAAAAAAAAwMDAwICAgIBAQEBAAAAAAAAAAAAAAAAAAAAAAAAAAABAQEBAQEBAV9fYWaKio2VgICCiIKChIuJiYuTYWFiZw0NDg4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAQEAAAAAEhITE35+gIaLi4yUgICBiX9/gYiJiYuTeHh5gEhISU0vLy8yJSUlJwICAgIAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAQEAAAAAGRkZGmtrbXKNjY+XioqNlYiIipGNjY+Wl5eZoYGBgYkyMjM2AQEBAQEBAQEAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAQEAAAAAAgICAjIyMjVUVFVaZWVmbFpaW2A5OTo9CQkJCgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAQEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQEBAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAgICAgICAgEBAQECAgICAgICAgEBAQEAAAAAAAAAAAAAAAAAAAAAAAAAAA==",
}

local ASSET_SIZE = { check = 15, x_dim = 14, x_ivory = 14, knob = 14, i_speed = 17,
    i_list = 17, i_speaker = 17, i_caption = 17, i_screen = 17, i_bars = 17,
    i_loop = 17, i_moon = 17 }

local B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
local function b64decode(s)
    local out = {}
    local acc, bits = 0, 0
    for i = 1, #s do
        local c = s:sub(i, i)
        if c ~= "=" then
            local v = B64:find(c, 1, true)
            if v then
                acc = acc * 64 + (v - 1)
                bits = bits + 6
                if bits >= 8 then
                    bits = bits - 8
                    local byte = math.floor(acc / (2 ^ bits)) % 256
                    out[#out + 1] = string.char(byte)
                end
            end
        end
    end
    return table.concat(out)
end

-- The assets live beside the script, which is the directory the app already
-- points libass at one level down.
local function script_dir()
    local fonts = mp.get_property("fonts-dir")
    if fonts and #fonts > 0 then
        local dir = fonts:gsub("[/\\]fonts$", "")
        if dir ~= fonts then
            return dir
        end
    end
    return nil
end

local assets_ready = nil
local function ensure_assets()
    if assets_ready ~= nil then
        return assets_ready
    end
    local dir = script_dir()
    if not dir then
        assets_ready = false
        return false
    end
    local ok = true
    for name, data in pairs(ASSETS) do
        local f = io.open(dir .. "/mivo-" .. name .. ".rgba", "wb")
        if f then
            f:write(b64decode(data))
            f:close()
        else
            ok = false
        end
    end
    assets_ready = ok
    if not ok then
        mp.log("warn", "mivo bar: could not write the image assets, falling back to drawn glyphs")
    end
    return ok
end

local blit_seq = 0
-- Images sit above the ASS layer in mpv, which is right for these four and
-- wrong for the panel frame. Each one is re-placed only when it moves.
-- A still the app supplied: raw RGBA on disk, its own size, drawn into the
-- card's plate. overlay-add takes pixels, so a JPEG path cannot be drawn;
-- the app decodes its own artwork and writes RGBA beside the bar's assets.
local function blit_rgba(key, path, sw, sh, x, y, w, h)
    if type(path) ~= "string" or path == "" or not sw or not sh or sw <= 0 or sh <= 0 then
        return false
    end
    local cur = state.blits[key]
    if cur and cur.path == path and math.abs(cur.x - x) < 0.5 and math.abs(cur.y - y) < 0.5
        and math.abs(cur.w - w) < 0.5 then
        return true
    end
    state.blits_used[key] = true
    local id = cur and cur.id or nil
    if not id then
        blit_seq = blit_seq + 1
        id = blit_seq
    end
    mp.commandv("overlay-add", tostring(id), tostring(round(x)), tostring(round(y)),
        path, "0", "bgra", tostring(sw), tostring(sh), tostring(sw * 4),
        tostring(round(w)), tostring(round(h)))
    state.blits[key] = { x = x, y = y, w = w, h = h, id = id, path = path }
    return true
end

local function blit(name, x, y, w, h)
    if not ensure_assets() then
        return false
    end
    local size = ASSET_SIZE[name] or 16
    w = w or size
    h = h or size
    local cur = state.blits[name]
    if cur and math.abs(cur.x - x) < 0.5 and math.abs(cur.y - y) < 0.5
        and math.abs(cur.w - w) < 0.5 then
        return true
    end
    state.blits_used[name] = true
    local id = cur and cur.id or nil
    if not id then
        blit_seq = blit_seq + 1
        id = blit_seq
    end
    mp.commandv("overlay-add", tostring(id), tostring(round(x)), tostring(round(y)),
        script_dir() .. "/mivo-" .. name .. ".rgba", "0", "bgra",
        tostring(size), tostring(size), tostring(size * 4),
        tostring(round(w)), tostring(round(h)))
    state.blits[name] = { x = x, y = y, w = w, h = h, id = id }
    return true
end

-- mpv composites `overlay-add` images above the ASS layer, so an image left
-- behind does not sit under the panel: it covers it. A frame marks every blit
-- it drew and clears the rest here. That is what put a still of the picture
-- across the middle of the English text-fitting panel while the Arabic one,
-- drawn later in the same run, was clean.
local function clear_blits(keep)
    local dead
    for key, b in pairs(state.blits or {}) do
        if not (keep and keep[key]) then
            mp.commandv("overlay-remove", tostring(b.id))
            dead = dead or {}
            dead[#dead + 1] = key
        end
    end
    for _, key in ipairs(dead or {}) do
        state.blits[key] = nil
    end
end

-- ---------------------------------------------------------------- panels
-- Panels spec (panels-spec.md), tier A numbers at 1600x900 scaled by the
-- bar's own scale. Chrome is drawn as ASS on the parent's instruction:
-- a real bezier rounded rect for the fill, a stroke for the 1px border and
-- a short stack of low-alpha rounded rects behind it for the shadow. mpv
-- composites `overlay-add` images above this layer, so a pre-rendered panel
-- PNG could only ever cover the text, not sit under it.

local PANEL = {
    pad = 8, radius = 16, header = 40, close = 26, close_inset = 10,
    row = 38, row_radius = 10, row_pad = 10,
    divider = 16, group_top = 4, label_line = 13, label_top = 6,
    slider = 16, ticks = 12, chips = 30, chip_min = 34, chip_gap = 6,
    cell = 40, cell_gap = 2, cell_pad = 12,
    cap = 8,
}
-- The chip group's own width: a 308 panel less its padding and the group's
-- 10 px insets on each side, and the row that carries what will not fit.
PANEL.chip_w_total = 272
PANEL.more_label = "More sizes"
-- Opaque (alpha 0x00), not the design's .74 and not the .96 that was here
-- before it. At .96 a frame with a hard vertical edge put a seam straight down
-- the stats panel: measured (25,20,25) on the magenta side against (20,25,25)
-- on the cyan side, 10 units of picture per channel, which reads as a fault in
-- the panel rather than as the frame behind it. Panels float above the scrim,
-- so nothing darker can carry the small labels for them (panels spec 11).
local PANEL_BG = "&H00141414"
-- The app's filled primary is red2 #B92D40 (the foundation's own value);
-- #F04452 is a signal, for a live badge or an active marker, not a button.
local RED2 = "&H00402DB9"
-- Text inside a panel is not the bar's text. The bar's tokens were tuned
-- against the scrimmed band; on a floating panel their ceiling is their own
-- alpha, so they are raised here only: section .50, meta .56, value .60.
local PANEL_LABEL = "&H80EEEEF2"
local PANEL_DIM = "&H70EEEEF2"
local PANEL_VALUE = "&H66EEEEF2"
local PANEL_BD = "&HDEFFFFFF"
local PANEL_ROW_SEL = "&HE05244F0"
local PANEL_HOVER = "&HEDFFFFFF"
local PANEL_DIV = "&HE8FFFFFF"
local CHIP_OFF_BD = "&HDBFFFFFF"
local ICON = "&H73EEEEF2"

-- Panel frames: the sheet's own sizes, one per panel.
local PANEL_W = {
    subs = 308, audio = 308, quality = 308, more = 356,
    speed = 308, chapters = 380, chapters_all = 380, loop = 308, sleep = 308, stats = 420,
    upnext = 340, preview = 340, all = 308,
}

-- Player-states spec 9: at tier C the More sheet is a smaller thing, 300 x 207
-- with a 14 radius, to match the tier C grammar of 34 px controls and 3 px
-- gaps. Built to the element values (pad 7, header 36, cell 36, gap 2), which
-- make the sheet 300 x 214: four 36 px rows, two 7 px pads and the header are
-- 200, and the sheet's own header carries an extra 7 the way the tier A one
-- carries 8, which is where the spec's 207 comes from. Flagged, not guessed.
PANEL.tier_c_more = {
    w = 300, radius = 14, pad = 7, header = 36, close = 24,
    cell = 36, cell_pad = 10, cell_radius = 9, icon = 15,
    cell_label = 12.5, cell_value = 10.5,
}

-- Player-states spec 12: the up-next card at tier C. 272 wide, radius 14, a
-- 153 px still that bleeds to the card's edge, and no header row at all: the
-- design's card carries its eyebrow inside the body, so the 36 px header the
-- panels have would be a second title over a card that already has one. The
-- body is 11 top, 12 sides, 15 bottom around an eyebrow, a title, a meta line
-- and a 30 px row, which is 112.
PANEL.tier_c_card = {
    w = 272, radius = 14, header = 0, close = 24,
    pad_top = 0, pad_v = 0, pad_side = 12, thumb_h = 153, body_h = 112,
}

-- Spec 3: the same card at tier A is 340 wide with a 191 still and a 140 body,
-- 331 in all. Its body is 120 with the sheet's 10 px pad above and below it,
-- and it has no header row either, which is why the design's 331 is 36 less
-- than a card carrying one.
PANEL.card_a = {
    w = 340, radius = 16, header = 0, close = 24,
    pad_top = 0, pad_v = 10, pad_side = 10, thumb_h = 191, body_h = 120,
}

-- Which chrome this panel is drawn with: the tier C sheet and the tier C card
-- only where the spec gives tier C numbers, the sheet's own sizes everywhere
-- else.
PANEL.chrome_for = function(tier, panel)
    if tier == "C" and panel == "more" then
        return PANEL.tier_c_more
    end
    if panel == "upnext" or panel == "preview" then
        if tier == "C" then
            return PANEL.tier_c_card
        end
        return PANEL.card_a
    end
    return nil
end

local LANGS = {
    ar = "Arabic", en = "English", fr = "French", es = "Spanish",
    de = "German", tr = "Turkish", hi = "Hindi", ur = "Urdu",
    ja = "Japanese", ko = "Korean", zh = "Chinese", ru = "Russian",
    it = "Italian", pt = "Portuguese", fa = "Persian", he = "Hebrew",
}

-- A quad along a segment: two of these make a check or a cross without
-- depending on a font having the glyph.
local function bar_quad(x1, y1, x2, y2, th)
    local dx, dy = x2 - x1, y2 - y1
    local len = math.sqrt(dx * dx + dy * dy)
    if len <= 0 then
        return { { x1, y1 }, { x1, y1 }, { x1, y1 }, { x1, y1 } }
    end
    local nx, ny = -dy / len * th / 2, dx / len * th / 2
    return {
        { x1 + nx, y1 + ny }, { x2 + nx, y2 + ny },
        { x2 - nx, y2 - ny }, { x1 - nx, y1 - ny },
    }
end

local function check_path(cx, cy, size, th)
    local a = { cx - size * 0.42, cy }
    local b = { cx - size * 0.08, cy + size * 0.34 }
    local c = { cx + size * 0.44, cy - size * 0.36 }
    return poly_path(bar_quad(a[1], a[2], b[1], b[2], th))
        .. " " .. poly_path(bar_quad(b[1], b[2], c[1], c[2], th))
end

local function cross_path(cx, cy, size, th)
    local r = size / 2
    return poly_path(bar_quad(cx - r, cy - r, cx + r, cy + r, th))
        .. " " .. poly_path(bar_quad(cx - r, cy + r, cx + r, cy - r, th))
end

local function ring_path(cx, cy, r, th)
    local outer = circle_path(cx, cy, r)
    return outer .. " " .. circle_path(cx, cy, math.max(1, r - th))
end

-- An arc with thickness: an annular sector, outer edge one way round and the
-- inner edge back. ASS has no stroked path, only filled polygons, so a
-- spinner has to be built as a shape.
local function arc_path(cx, cy, r_out, r_in, a0, a1)
    local steps = 24
    local pts = {}
    for i = 0, steps do
        local a = a0 + (a1 - a0) * i / steps
        pts[#pts + 1] = { cx + r_out * math.sin(a), cy - r_out * math.cos(a) }
    end
    for i = steps, 0, -1 do
        local a = a0 + (a1 - a0) * i / steps
        pts[#pts + 1] = { cx + r_in * math.sin(a), cy - r_in * math.cos(a) }
    end
    return poly_path(pts)
end

local function channel_label(tr)
    local n = tonumber(tr["demux-channel-count"]) or 0
    if n == 1 then return "Mono" end
    if n == 2 then return "Stereo" end
    if n == 6 then return "5.1" end
    if n == 8 then return "7.1" end
    if n > 0 then return n .. "ch" end
    return tr.codec and tostring(tr.codec):upper() or nil
end

local function track_label(tr, fallback)
    if tr.title and #tr.title > 0 then
        return tr.title
    end
    local lang = tr.lang and tostring(tr.lang):lower() or nil
    if lang and LANGS[lang] then
        return LANGS[lang]
    end
    if lang and #lang > 0 then
        return lang:upper()
    end
    return fallback
end

local function lang_of(tr)
    local lang = tr.lang and tostring(tr.lang):upper() or nil
    return lang
end

-- ---------------------------------------------------------- panel contents
-- Every item is a block with its own height, so the panel's height is the
-- sum of what it actually holds and never a guessed constant.

local function row(label, meta, selected, act)
    return { kind = "row", h = PANEL.row, label = label, meta = meta, selected = selected, act = act }
end

local function sub_rows()
    local rows = { row("Off", nil, not state.subs, function() mp.set_property("sid", "no") end) }
    for _, tr in ipairs(state.tracks.sub or {}) do
        local meta
        if tr.forced then
            meta = "FORCED"
        elseif tr["hearing-impaired"] then
            meta = "SDH"
        elseif tr.external then
            meta = "EXTERNAL"
        else
            meta = tr.codec and tostring(tr.codec):upper()
        end
        rows[#rows + 1] = row(track_label(tr, "Subtitles"), meta,
            state.sid ~= nil and state.sid == tr.id,
            function() mp.set_property("sid", tostring(tr.id)) end)
    end
    -- The design's last row in this list. The picker itself belongs to the
    -- app: a file dialog is a window thing and mpv has none, so the press
    -- asks the app for one and the app answers with a path (see `sub-file`).
    rows[#rows + 1] = row("Load from file" .. TXT.ell, nil, false, function()
        PANEL.request_sub_file()
    end)
    return rows
end

local function audio_rows()
    local rows = {}
    for _, tr in ipairs(state.tracks.audio or {}) do
        rows[#rows + 1] = row(track_label(tr, "Audio"), channel_label(tr),
            state.aid ~= nil and state.aid == tr.id,
            function() mp.set_property("aid", tostring(tr.id)) end)
    end
    return rows
end

-- The quality list belongs to the app: it holds the sources, mpv only ever
-- sees the one URL it was given. The app sends it with
-- `script-message-to mivo_bar qualities {json}` and gets the pick back as
-- `script-message mivo-quality <id>`.
local function quality_rows()
    local rows = {}
    for _, q in ipairs(state.qualities or {}) do
        rows[#rows + 1] = row(q.label or tostring(q.id), q.meta,
            state.quality_cur ~= nil and q.id == state.quality_cur,
            function() mp.commandv("script-message", "mivo-quality", tostring(q.id)) end)
    end
    return rows
end

local SPEEDS = { 0.5, 0.75, 1.0, 1.25, 1.5, 2.0 }
local function speed_rows()
    local rows = {}
    for _, v in ipairs(SPEEDS) do
        rows[#rows + 1] = row(string.format("%.2gx", v), nil,
            math.abs((state.speed or 1) - v) < 0.01,
            function() mp.set_property_number("speed", v) end)
    end
    return rows
end

-- Which chapter the playhead is in, so the list can mark it.
local function current_chapter()
    local idx = nil
    for i, ch in ipairs(state.chapters or {}) do
        if state.time >= ch.time then idx = i end
    end
    return idx
end

local function chapter_rows(limit)
    local rows = {}
    local cur = current_chapter()
    for i, ch in ipairs(state.chapters or {}) do
        if limit and i > limit then break end
        rows[#rows + 1] = {
            kind = "row", h = 34, label = ch.title or ("Chapter " .. i),
            meta = fmt_time(ch.time, false), selected = (i == cur), no_check = true,
            meta_warn = (i == cur),
            act = function() mp.commandv("seek", string.format("%.3f", ch.time), "absolute") end,
        }
    end
    if #rows == 0 then
        rows[1] = { kind = "note", h = PANEL.row, label = "No chapters in this file" }
    end
    return rows
end

-- The count row is a door, not a scrollbar: it opens the full list.
local function chapters_items()
    local items = chapter_rows(6)
    local n = #(state.chapters or {})
    if n > 0 then
        items[#items + 1] = { kind = "divider", h = 1 }
        items[#items + 1] = { kind = "countrow", h = 32,
            label = (n == 1) and "1 chapter" or (n .. " chapters"),
            act = function() state.panel = "chapters_all" end }
    end
    return items, "CHAPTERS"
end

local function chapters_all_items()
    local items = chapter_rows(12)
    return items, "CHAPTERS"
end

local function loop_rows()
    local function set(file, playlist)
        return function()
            mp.set_property("loop-file", file)
            mp.set_property("loop-playlist", playlist)
        end
    end
    local file = state.loop_file or "no"
    local list = state.loop_playlist or "no"
    return {
        row("Off", nil, file == "no" and list == "no", set("no", "no")),
        row("This file", nil, file ~= "no", set("inf", "no")),
        row("Whole playlist", nil, file == "no" and list ~= "no", set("no", "inf")),
    }
end

-- Six rows, and "End of episode" stops at eof rather than after a count.
local SLEEPS = { { "Off", 0 }, { "15 minutes", 15 }, { "30 minutes", 30 },
    { "45 minutes", 45 }, { "1 hour", 60 }, { "End of episode", -1 } }

local function sleep_clear()
    if state.sleep_timer then
        state.sleep_timer:kill()
        state.sleep_timer = nil
    end
    state.sleep_min = nil
    state.sleep_at = nil
    state.sleep_eof = false
end

local function sleep_rows()
    local rows = {}
    for _, s in ipairs(SLEEPS) do
        local minutes = s[2]
        rows[#rows + 1] = row(s[1], nil, (state.sleep_min or 0) == minutes
            or (minutes == -1 and state.sleep_eof), function()
            sleep_clear()
            if minutes > 0 then
                state.sleep_min = minutes
                state.sleep_at = mp.get_time() + minutes * 60
                state.sleep_timer = mp.add_timeout(minutes * 60, function()
                    mp.set_property("pause", true)
                    sleep_clear()
                    show()
                    render()
                end)
            elseif minutes == -1 then
                state.sleep_eof = true
                mp.set_property("keep-open", "yes")
            end
        end)
    end
    rows[#rows + 1] = { kind = "footer", h = PANEL.row, label = "STOPS IN",
        value = state.sleep_at and ltr(fmt_time(math.max(0, state.sleep_at - mp.get_time()), false))
            or (state.sleep_eof and "EOF" or "OFF"),
        warn = state.sleep_at ~= nil }
    return rows
end

-- The readout reads mpv's own properties; nothing here needs the app.
local function stat_rows()
    local function v(k)
        local x = state.stat and state.stat[k]
        if x == nil or x == "" then return "-" end
        return tostring(x)
    end
    local function section(label, rows_)
        return { kind = "section", h = 24 + #rows_ * 24, label = label, rows = rows_ }
    end
    return {
        section("VIDEO", { { "Codec", v("vcodec") }, { "Resolution", v("resolution") },
            { "Output", v("output") },
            { "Frame rate", v("fps") }, { "Bitrate", v("vbitrate") } }),
        { kind = "divider", h = PANEL.divider },
        section("AUDIO", { { "Codec", v("acodec") }, { "Channels", v("channels") },
            { "Sample rate", v("samplerate") }, { "Delay", v("adelay") } }),
        { kind = "divider", h = PANEL.divider },
        section("PLAYBACK", { { "Dropped frames", v("drops"), warn = (tonumber(state.stat and state.stat.drops) or 0) > 0 },
            { "Decoder", v("decoder") }, { "Cache", v("cache") },
            { "Container", v("container") } }),
    }
end

local function stats_rows()
    return {
        row("Off", nil, not state.stats, function() state.stats = false end),
        row("On", nil, state.stats, function()
            mp.commandv("script-binding", "stats/display-stats-toggle")
            state.stats = not state.stats
        end),
    }
end

local function all_rows()
    local kind = state.panel_kind or "audio"
    if kind == "subs" then return sub_rows() end
    if kind == "quality" then return quality_rows() end
    if kind == "chapters" then return chapter_rows() end
    return audio_rows()
end

local function all_header()
    local kind = state.panel_kind or "audio"
    if kind == "subs" then return "ALL SUBTITLE TRACKS" end
    if kind == "quality" then return "ALL QUALITIES" end
    if kind == "chapters" then return "ALL CHAPTERS" end
    return "ALL AUDIO TRACKS"
end

-- Group blocks: a label line with its value, then either a slider with its
-- ticks or a row of chips.
local function group_slider(label, value, frac, ticks, act)
    return { kind = "slidergroup", h = PANEL.group_top + PANEL.label_line + PANEL.label_top + 9
        + PANEL.slider + 2 + PANEL.ticks,
        label = label, value = value, frac = frac, ticks = ticks, act = act }
end

local function group_chips(label, value, chips)
    local h = PANEL.chips + 10 + PANEL.group_top + (label and 0 or 15)
    if label then
        h = h + PANEL.label_line + PANEL.label_top + 9
    end
    return { kind = "chipgroup", h = h, label = label, value = value, chips = chips }
end

local function size_value()
    return string.format("%d%%", round((state.sub_scale or 1) * 100))
end

local function subs_items()
    local items = {}
    for _, r in ipairs(sub_rows()) do items[#items + 1] = r end
    items[#items + 1] = { kind = "divider", h = PANEL.divider }
    items[#items + 1] = group_slider("Size", size_value(),
        ((state.sub_scale or 1) - 0.7) / 0.8,
        { "S", "M", "L", "XL" },
        function(p) mp.set_property_number("sub-scale", 0.7 + p * 0.8) end)
    local bg = state.sub_bg or "soft"
    local function set_bg(mode)
        return function()
            state.sub_bg = mode
            local alpha = (mode == "none") and "00" or (mode == "solid" and "FF" or "80")
            mp.set_property("sub-back-color", "#" .. alpha .. "000000")
        end
    end
    items[#items + 1] = group_chips("Background", nil, {
        { label = "None", act = set_bg("none"), selected = bg == "none" },
        { label = "Soft", act = set_bg("soft"), selected = bg == "soft" },
        { label = "Solid", act = set_bg("solid"), selected = bg == "solid" },
    })
    return items, "SUBTITLES"
end

local function audio_items()
    local items = {}
    for _, r in ipairs(audio_rows()) do items[#items + 1] = r end
    items[#items + 1] = { kind = "divider", h = PANEL.divider }
    items[#items + 1] = group_slider("Delay", ltr(string.format("%+.1f s", state.audio_delay or 0)),
        ((state.audio_delay or 0) + 0.5),
        { "-0.5", "0", "+0.5" },
        function(p) mp.set_property_number("audio-delay", math.floor(p * 4 + 0.5) / 2 - 0.5) end)
    -- The boost row carries the group's own bottom padding in the sheet.
    items[#items + 1] = { kind = "row", h = PANEL.row + 13, label = "Boost dialogue",
        meta = state.boost and "On" or "Off", selected = false,
        act = function() mp.commandv("cycle-values", "audio-normalize-downmix", "yes", "no") end }
    return items, "AUDIO"
end

local function quality_items()
    local items = {}
    local rows = quality_rows()
    if #rows == 0 then
        items[1] = { kind = "note", h = PANEL.row, label = "No qualities from the app" }
    else
        for _, r in ipairs(rows) do items[#items + 1] = r end
    end
    items[#items + 1] = { kind = "divider", h = PANEL.divider }
    local hw = state.hwdec or "auto"
    local function set_hw(v)
        return function()
            state.hwdec = v
            mp.set_property("hwdec", v)
        end
    end
    items[#items + 1] = group_chips(nil, nil, {
        { label = "Auto", act = set_hw("auto"), selected = hw == "auto" },
        { label = "Hardware", act = set_hw("d3d11va"), selected = hw == "d3d11va" },
        { label = "Software", act = set_hw("no"), selected = hw == "no" },
    })
    return items, "QUALITY"
end

local function more_items(M)
    local mc = PANEL.chrome_for(M.tier, "more")
    local cell_h = (mc and mc.cell) or PANEL.cell
    local cells = {
        { label = "Speed", value = string.format("%.2gx", state.speed or 1), icon = "speed",
          act = function() state.panel = "speed" end },
        { label = "Chapters", value = tostring(#(state.chapters or {})), icon = "list",
          act = function() state.panel = "chapters" end },
        { label = "Audio", value = channel_label(state.tracks.audio and state.tracks.audio[1] or {}) or "Off",
          icon = "speaker", act = function() state.panel = "audio" end },
        { label = "Subtitles", value = (state.sub_lang or (state.subs and "On" or "Off")), icon = "caption",
          act = function() state.panel = "subs" end },
        { label = "Quality", value = state.quality_label or "Auto", icon = "screen",
          act = function() state.panel = "quality" end },
        { label = "Stats", value = state.stats and "On" or "Off", icon = "bars",
          act = function() state.panel = "stats" end },
        { label = "Loop", value = (state.loop_file ~= "no" and state.loop_file) or "Off", icon = "loop",
          act = function() state.panel = "loop" end },
        { label = "Sleep", value = state.sleep_min and (state.sleep_min .. " min") or "Off", icon = "moon",
          act = function() state.panel = "sleep" end },
    }
    return { { kind = "cells", h = 4 * cell_h + 3 * PANEL.cell_gap, cells = cells } }, "MORE"
end

local function list_items(rows)
    local items = {}
    local shown = math.min(#rows, PANEL.cap)
    for i = 1, shown do items[#items + 1] = rows[i] end
    if #rows > PANEL.cap then
        items[#items + 1] = row("All tracks", tostring(#rows), false, function()
            state.panel_kind = state.panel
            state.panel = "all"
        end)
    end
    return items
end

-- One path for changing episode: the two buttons, the N / Shift N keys and
-- the up-next card all come through here, so they cannot drift apart. The
-- playlist is the source of truth; the script message is a notification so
-- the app can update its own state.
local function go_episode(dir)
    if dir == "prev" then
        if (state.playlist_pos or 0) <= 0 then
            return
        end
        mp.commandv("playlist-prev")
    else
        if state.playlist_count <= state.playlist_pos + 1 then
            return
        end
        mp.commandv("playlist-next")
    end
    mp.commandv("script-message", "mivo-" .. dir)
end

-- The up-next card. The app owns the next episode, so it sends the copy and
-- (when it has one) a thumbnail path; the bar owns the countdown and the
-- progress line.
local function upnext_items()
    local u = state.upnext or {}
    local CH = PANEL.chrome_for(metrics().tier, "upnext")
    local items = {}
    items[#items + 1] = { kind = "thumb", h = (CH and CH.thumb_h) or 191, path = u.thumb,
        path_w = u.thumb_w, path_h = u.thumb_h }
    items[#items + 1] = { kind = "cardbody", h = (CH and CH.body_h) or 120,
        eyebrow = u.eyebrow, title = u.title,
        meta = state.rtl and isolate(u.meta) or u.meta,
        button = u.button or "Play next", countdown = u.countdown,
        progress = u.progress, act = function()
            go_episode("next")
            state.panel = nil
        end }
    return items, "UP NEXT"
end

-- The hover preview is the up-next card, with the episode under the mouse
-- and no button: the card next to it must not disagree with it, so there is
-- one card, not two.
local function preview_items()
    local dir = state.hover_ep or "next"
    local e = (state.episodes or {})[dir] or {}
    local CH = PANEL.chrome_for(metrics().tier, "preview")
    local items = {}
    items[#items + 1] = { kind = "thumb", h = (CH and CH.thumb_h) or 191, path = e.thumb,
        path_w = e.thumb_w, path_h = e.thumb_h }
    -- Three lines and no button: the body is exactly as tall as its copy, so
    -- the card does not hang an empty band under the title.
    items[#items + 1] = { kind = "cardbody", h = (CH and CH.body_h and CH.body_h - 34) or 78,
        eyebrow = e.eyebrow or (state.rtl
            and (dir == "prev" and "\216\167\217\132\216\173\217\132\217\130\216\169\32\216\167\217\132\216\179\216\167\216\168\217\130\216\169" or "\216\167\217\132\216\173\217\132\217\130\216\169\32\216\167\217\132\216\170\216\167\217\132\217\138\216\169")
            or (dir == "prev" and "PREVIOUS EPISODE" or "NEXT EPISODE")),
        title = e.title,
        meta = state.rtl and isolate(e.meta) or e.meta }
    return items, dir == "prev" and "PREVIOUS" or "NEXT"
end

-- 9. Text fitting, on the data no panel carries yet: a label long enough to
-- truncate, the panel's reserved meta cell, a size that differs across the
-- selection (a range, not two stacked values), and a chip group with more
-- options than two lines hold. Reached only from MIVO_BAR_PROOF_PANELS=typing,
-- the same proof-only door the quality list uses; no app path opens it.
local function typing_items(variant)
    local items = {}
    -- The bisect: the English frame loses a band of this panel while the Arabic
    -- one of the same panel draws it, so the same data is shot three ways and
    -- the hole is followed to the item it belongs to.
    if variant == "rows" then
        items[#items + 1] = row("Rows removed for the bisect", nil, false, nil)
        return items, "TEXT FITTING"
    end
    local want_slider = variant ~= "chips"
    local want_chips = variant ~= "chips"
    items[#items + 1] = row("English (SDH) - Signs and Songs, US broadcast", "recommended", false, nil)
    items[#items + 1] = row("Fran\195\167ais (Canada) - Sous-titres complets", "SDH", true, nil)
    items[#items + 1] = row("\216\170\216\185\216\178\217\138\216\178 \216\167\217\132\216\173\217\136\216\167\216\177", "\217\133\217\136\216\181\217\137 \216\168\217\135", false, nil)
    items[#items + 1] = { kind = "divider", h = PANEL.divider }
    if want_slider then
        local size = group_slider("Size", "S\226\128\147XL", 0.4, { "S", "M", "L", "XL" }, function() end)
        -- A ranged slider: no knob, and the covered span as the lighter band.
        size.range = { 0.25, 0.85 }
        items[#items + 1] = size
    end
    if want_chips then
        local chips = {}
        for i, text in ipairs({ "None", "Soft", "Solid", "Boxed", "Outline", "Blur", "Custom", "Reset", "Default" }) do
            chips[#chips + 1] = { label = text, selected = i == 2 }
        end
        items[#items + 1] = group_chips("Background", nil, chips)
    end
    return items, "TEXT FITTING"
end

local function panel_items(M)
    local p = state.panel
    if p == "typing" then return typing_items() end
    if p == "typing2" then return typing_items("chips") end
    if p == "typing3" then return typing_items("rows") end
    if p == "subs" then return subs_items() end
    if p == "audio" then return audio_items() end
    if p == "quality" then return quality_items() end
    if p == "more" then return more_items(M) end
    if p == "speed" then return list_items(speed_rows()), "SPEED" end
    if p == "chapters" then return chapters_items() end
    if p == "chapters_all" then return chapters_all_items() end
    if p == "loop" then return list_items(loop_rows()), "LOOP" end
    if p == "sleep" then return sleep_rows(), "SLEEP" end
    if p == "stats" then return stat_rows(), "STATS" end
    if p == "upnext" then return upnext_items() end
    if p == "preview" then return preview_items() end
    if p == "all" then return list_items(all_rows()), all_header() end
    return {}, ""
end

-- ------------------------------------------------------------- panel frame

local function panel_metrics(M)
    local items, header = panel_items(M)
    -- The chrome has to be known before the height uses it: a card's header is
    -- zero and its padding lives inside its body, so the sheet's 10 px frame
    -- padding would be 56 px of empty card under the body.
    local CH = PANEL.chrome_for(M.tier, state.panel)
    -- Panels are fixed pixels at every width (panels spec 7.4): the bar
    -- scales at tier A, the panels never do.
    local s = 1
    local header_h = ((CH and CH.header) or PANEL.header) * s
        + ((state.panel == "more" and not CH) and 8 or 0) * s
    local h = ((CH and CH.pad_v) or PANEL.pad) * 2 * s + header_h
    -- A chip group's height is its real line count (9.4): two lines at most,
    -- and one line more per line when its More sizes row has been opened.
    for i, it in ipairs(items) do
        if it.kind == "chipgroup" then
            it.key = it.key or ("chip" .. i)
            it.base_h = it.base_h or it.h
            local expanded = state.more_chips and state.more_chips[it.key]
            local reserve = expanded and 0 or (PANEL.chip_w(PANEL.more_label, 1) + PANEL.chip_gap)
            local _, _, lines = PANEL.chip_place(it.chips, 1, 0, PANEL.chip_w_total, reserve,
                expanded and math.huge or 2)
            local shown = expanded and lines or math.min(lines, 2)
            it.h = it.base_h + (shown - 1) * (PANEL.chips + PANEL.chip_gap)
        end
    end
    for _, it in ipairs(items) do
        h = h + (it.h or PANEL.row) * s
    end
    local w = ((CH and CH.w) or PANEL_W[state.panel] or 308) * s
    local x
    if state.rtl then
        x = M.left + M.side
    else
        x = M.left + M.fw - M.side - w
    end
    local bottom = Y(M, M.band)
    local top = bottom - h
    if top < state.oy then
        top = state.oy
    end
    -- The card's still bleeds to the card's edge, so its own padding is the
    -- card's, not the sheet's: a chrome may say 0 at the top and 12 at the
    -- sides, and the thumb then starts at the card's top corner.
    local pad = ((CH and CH.pad_side) or PANEL.pad) * s
    return {
        x = x, y = top, w = w, h = h, bottom = bottom, header = header, items = items, s = s,
        body_x = x + pad, body_w = w - pad * 2,
        cursor = top + ((CH and CH.pad_top) or PANEL.pad) * s,
    }
end

PANEL.chip_w = function(label, s)
    return math.max(PANEL.chip_min * s, text_width(label, 12 * s) + 18 * s)
end

-- One chip draw, so a chip looks the same on whichever line it lands on.
PANEL.draw_chip = function(out, hits, c, x, y, chip_h, s, key)
    local w = PANEL.chip_w(c.label, s)
    if c.selected then
        out[#out + 1] = fill(CHIPON, OPAQUE, rr_path(x, y, w, chip_h, 9 * s))
        out[#out + 1] = stroke(CHIPONBD, OPAQUE, math.max(1, round(s)), rr_path(x, y, w, chip_h, 9 * s))
    else
        out[#out + 1] = fill(CHIPBG, OPAQUE, rr_path(x, y, w, chip_h, 9 * s))
        out[#out + 1] = stroke(CHIP_OFF_BD, OPAQUE, math.max(1, round(s)), rr_path(x, y, w, chip_h, 9 * s))
    end
    if state.hover_panel == key then
        out[#out + 1] = fill(PANEL_HOVER, OPAQUE, rr_path(x, y, w, chip_h, 9 * s))
    end
    out[#out + 1] = label_mid(x + w / 2, y + chip_h / 2, 12 * s,
        font_for(c.label, F_TEXT_BOLD), 700, IVORY, OPAQUE, "0", c.label)
    hits[#hits + 1] = { x = x, y = y, w = w, h = chip_h, key = key, act = c.act }
end

-- 9.4 Chips wrap at a 6 px gap and a group never takes a third line: what
-- does not fit in two goes behind a More sizes row, because an ASS overlay
-- cannot scroll a clipped list inside a rounded box. `reserve` keeps room on
-- the second line for that row.
PANEL.chip_place = function(items, s, x0, max_w, reserve, cap)
    cap = cap or 2
    local placed, cx, line = {}, x0, 1
    for _, c in ipairs(items) do
        local w = PANEL.chip_w(c.label, s)
        local limit = x0 + max_w - ((line == 2) and reserve or 0)
        if cx > x0 and cx + w > limit then
            line = line + 1
            cx = x0
        end
        if line > cap then
            return placed, true, line
        end
        placed[#placed + 1] = { c = c, x = cx, w = w, line = line }
        cx = cx + w + PANEL.chip_gap * s
    end
    return placed, false, line
end

local function draw_cell_icon(out, name, x, y, s)
    local c = ICON
    local cx, cy = x + 8.5 * s, y + 8.5 * s
    if name == "speed" then
        out[#out + 1] = stroke(c, OPAQUE, math.max(1, round(1.4 * s)), ring_path(cx, cy, 7.5 * s, 3 * s))
        out[#out + 1] = fill(c, OPAQUE, poly_path(bar_quad(cx, cy, cx + 4 * s, cy - 5 * s, 1.6 * s)))
    elseif name == "list" then
        for i = 0, 2 do
            out[#out + 1] = fill(c, OPAQUE, rr_path(cx - 7 * s, cy - 5 * s + i * 5 * s, 14 * s, 1.6 * s, 0.8 * s))
        end
    elseif name == "speaker" then
        out[#out + 1] = fill(c, OPAQUE, poly_path({
            { cx - 7 * s, cy - 3 * s }, { cx - 2 * s, cy - 3 * s }, { cx + 2 * s, cy - 7 * s },
            { cx + 2 * s, cy + 7 * s }, { cx - 2 * s, cy + 3 * s }, { cx - 7 * s, cy + 3 * s } }))
        out[#out + 1] = stroke(c, OPAQUE, math.max(1, round(1.3 * s)), ring_path(cx + 1 * s, cy, 6 * s, 3.4 * s))
    elseif name == "caption" then
        out[#out + 1] = stroke(c, OPAQUE, math.max(1, round(1.4 * s)), rr_path(cx - 7.5 * s, cy - 5 * s, 15 * s, 10 * s, 2 * s))
        out[#out + 1] = fill(c, OPAQUE, rr_path(cx - 4.5 * s, cy + 0.5 * s, 4 * s, 1.6 * s, 0.8 * s))
        out[#out + 1] = fill(c, OPAQUE, rr_path(cx + 1 * s, cy + 0.5 * s, 3.5 * s, 1.6 * s, 0.8 * s))
    elseif name == "screen" then
        out[#out + 1] = stroke(c, OPAQUE, math.max(1, round(1.4 * s)), rr_path(cx - 8 * s, cy - 6 * s, 16 * s, 11 * s, 2 * s))
        out[#out + 1] = fill(c, OPAQUE, rr_path(cx - 3 * s, cy + 5 * s, 6 * s, 1.6 * s, 0.8 * s))
    elseif name == "bars" then
        local hs = { 4, 9, 6 }
        for i = 1, 3 do
            out[#out + 1] = fill(c, OPAQUE,
                rr_path(cx - 7 * s + (i - 1) * 5 * s, cy + 6 * s - hs[i] * s, 2.4 * s, hs[i] * s, 1.2 * s))
        end
    elseif name == "loop" then
        out[#out + 1] = stroke(c, OPAQUE, math.max(1, round(1.4 * s)), rr_path(cx - 7 * s, cy - 5 * s, 14 * s, 10 * s, 4 * s))
        out[#out + 1] = fill(c, OPAQUE, poly_path({
            { cx + 1 * s, cy - 8 * s }, { cx + 5 * s, cy - 5 * s }, { cx + 1 * s, cy - 2 * s } }))
    elseif name == "moon" then
        local pts = {}
        for i = 0, 17 do
            local a = -1.9 + i * (3.4 / 17)
            pts[#pts + 1] = { cx + math.cos(a) * 7.5 * s, cy + math.sin(a) * 7.5 * s }
        end
        for i = 0, 12 do
            local a = 1.9 - i * (3.4 / 12)
            pts[#pts + 1] = { cx + 4 * s + math.cos(a) * 7.5 * s, cy + math.sin(a) * 7.5 * s }
        end
        out[#out + 1] = fill(c, OPAQUE, poly_path(pts))
    end
end

local function draw_panel(M)
    local P = panel_metrics(M)
    local CH = PANEL.chrome_for(M.tier, state.panel)
    local s = P.s
    local out = {}
    local hits = {}
    -- The panel's meta cell, from its widest meta string (9.1).
    local meta_col = 0
    for _, it in ipairs(P.items) do
        if it.kind == "row" and type(it.meta) == "string" and #it.meta > 0 then
            local w = text_width(it.meta, 11 * s)
                + TXT.track * s * math.max(0, #utf8_chars(it.meta) - 1)
            if w > meta_col then
                meta_col = w
            end
        end
    end

    -- Chrome, in the sheet's own order: six shadow events, each the same
    -- rounded path 2 px larger and 2 px lower than the last, then the fill,
    -- then the 1 px border with its fill suppressed.
    local sh = { { 2, 0xE6 }, { 4, 0xEE }, { 6, 0xF2 }, { 8, 0xF5 }, { 10, 0xF7 }, { 12, 0xFA } }
    for _, l in ipairs(sh) do
        local grow = l[1] * s
        out[#out + 1] = fill(BLACK, l[2],
            rr_path(P.x - grow, P.y + grow, P.w + grow * 2, P.h + grow * 2,
                (((CH and CH.radius) or PANEL.radius) + grow) * s))
    end
    local radius = (CH and CH.radius) or PANEL.radius
    out[#out + 1] = fill(PANEL_BG, OPAQUE, rr_path(P.x, P.y, P.w, P.h, radius * s))
    out[#out + 1] = stroke(PANEL_BD, OPAQUE, math.max(1, round(s)), rr_path(P.x, P.y, P.w, P.h, radius * s))

    -- Header: title on the panel's own side, close on the other.
    local head_y = P.cursor
    local header_h = ((CH and CH.header) or PANEL.header) * s
        + ((state.panel == "more" and not CH) and 8 or 0) * s
    local title_x = state.rtl and (P.x + P.w - 10 * s) or (P.x + 10 * s)
    local title_y = head_y + (header_h - 10 * s * 1.3) / 2
    local header_font = font_for(P.header, F_TEXT_BLACK)
    local header_track = has_arabic(P.header) and "0" or string.format("%.2f", 1.8 * s)
    if header_h <= 0 then
        -- A card with no header row: its eyebrow is in the body and there is
        -- nothing to close here (the card is dismissed the way the panels are).
    elseif state.rtl then
        out[#out + 1] = label_right(title_x, title_y, 10 * s, header_font, 800, PANEL_LABEL, OPAQUE,
            header_track, P.header)
    else
        out[#out + 1] = label(title_x, title_y, 10 * s, header_font, 800, PANEL_LABEL, OPAQUE,
            header_track, P.header)
    end
    -- A preview is not dismissable: there is nothing to close, and a close
    -- button would be a control that only hides a card the mouse is holding
    -- open anyway.
    -- The close sits in the header when the panel has one, and in the still's
    -- top corner when it does not: the design's card has no header row, and a
    -- card the viewer cannot dismiss would be worse than an X on the artwork.
    local close_sz = ((CH and CH.close) or PANEL.close) * s
    local close_x = state.rtl and (P.x + PANEL.close_inset * s)
        or (P.x + P.w - PANEL.close_inset * s - close_sz)
    local close_y = header_h > 0 and (head_y + (header_h - close_sz) / 2)
        or (P.y + PANEL.close_inset * s)
    local close = { x = close_x, y = close_y, w = close_sz, h = close_sz }
    if state.panel ~= "preview" and close_sz > 0 then
        if header_h <= 0 then
            -- Over artwork the X needs its own darkness to read.
            out[#out + 1] = fill(BLACK, 0x66,
                rr_path(close.x - 3 * s, close.y - 3 * s, close.w + 6 * s, close.h + 6 * s, 8 * s))
        end
        if state.hover_panel == "close" then
            out[#out + 1] = fill(PANEL_HOVER, OPAQUE, rr_path(close.x, close.y, close.w, close.h, 8 * s))
        end
        local xname = state.hover_panel == "close" and "x_ivory" or "x_dim"
        if not blit(xname, close.x + close.w / 2 - 7 * s, close.y + close.h / 2 - 7 * s, 14 * s, 14 * s) then
            out[#out + 1] = fill(state.hover_panel == "close" and IVORY or PANEL_LABEL, OPAQUE,
                cross_path(close.x + close.w / 2, close.y + close.h / 2, 14 * s, math.max(1, 1.4 * s)))
        end
        hits[#hits + 1] = { x = close.x, y = close.y, w = close.w, h = close.h, key = "close",
            act = function() state.panel = nil end }
    end
    if state.panel == "chapters_all" then
        local dir = state.rtl and 1 or -1
        local bx = state.rtl and (P.x + P.w - 18 * s) or (P.x + 18 * s)
        local bcy = head_y + header_h / 2
        out[#out + 1] = fill(state.hover_panel == "back" and IVORY or PANEL_LABEL, OPAQUE,
            poly_path({ { bx + dir * 4 * s, bcy - 6 * s }, { bx - dir * 3 * s, bcy },
                { bx + dir * 4 * s, bcy + 6 * s } }))
        hits[#hits + 1] = { x = P.x + 6 * s, y = head_y, w = 30 * s, h = header_h, key = "back",
            act = function() state.panel = "chapters" end }
    end
    P.cursor = P.cursor + header_h

    local n = 0
    for _, it in ipairs(P.items) do
        n = n + 1
        local ih = (it.h or PANEL.row) * s
        local y = P.cursor
        if it.kind == "row" then
            local key = "row" .. n
            local hot = state.hover_panel == key
            if it.selected then
                out[#out + 1] = fill(PANEL_ROW_SEL, OPAQUE,
                    rr_path(P.body_x, y + 1 * s, P.body_w, ih - 2 * s, PANEL.row_radius * s))
            elseif hot then
                out[#out + 1] = fill(PANEL_HOVER, OPAQUE,
                    rr_path(P.body_x, y + 1 * s, P.body_w, ih - 2 * s, PANEL.row_radius * s))
            end
            local text_y = y + (PANEL.row * s - 13.5 * s * 1.3) / 2
            -- 9.1 The meta cell is reserved from the widest string in the
            -- panel, not sized per row, so 1.0x to 1.25x never moves a label.
            -- What is left, less 10 px of gap and 23 px for a check, is the
            -- label column: the label truncates rather than running under the
            -- value, and the row stays 38 tall.
            local check_w = (it.selected and not it.no_check) and 23 * s or 0
            local label_max = P.body_w - PANEL.row_pad * s * 2 - 10 * s - meta_col - check_w
            local text = TXT.fit(it.label, 13.5 * s, label_max)
            if state.rtl then
                out[#out + 1] = label_right(P.body_x + P.body_w - PANEL.row_pad * s, text_y,
                    13.5 * s, font_for(text, F_TEXT), 600, IVORY, OPAQUE, "0", text)
            else
                out[#out + 1] = label(P.body_x + PANEL.row_pad * s, text_y,
                    13.5 * s, font_for(text, F_TEXT), 600, IVORY, OPAQUE, "0", text)
            end
            if it.meta and #it.meta > 0 then
                -- 9.5 The meta's 0.06 em tracking is Latin only: on an Arabic
                -- value it breaks joining and invalidates its width.
                local mtrack = has_arabic(it.meta) and "0" or string.format("%.2f", TXT.track * s)
                local mface = font_for(it.meta, F_TEXT_BOLD)
                local mcolour = it.meta_warn and RED or PANEL_DIM
                if state.rtl then
                    -- Mirrored: the value takes the cell the label left free.
                    out[#out + 1] = label(P.body_x + PANEL.row_pad * s + check_w,
                        text_y + 1.5 * s, 11 * s, mface, 700, mcolour, OPAQUE, mtrack,
                        value_text(it.meta))
                else
                    out[#out + 1] = label_right(P.body_x + P.body_w - PANEL.row_pad * s - check_w,
                        text_y + 1.5 * s, 11 * s, mface, 700, mcolour, OPAQUE, mtrack, it.meta)
                end
            end
            if it.selected and not it.no_check then
                local cx = state.rtl and (P.body_x + PANEL.row_pad * s + 7.5 * s)
                    or (P.body_x + P.body_w - PANEL.row_pad * s - 7.5 * s)
                if not blit("check", cx - 7.5 * s, y + PANEL.row * s / 2 - 7.5 * s, 15 * s, 15 * s) then
                    out[#out + 1] = fill(RED, OPAQUE,
                        check_path(cx, y + PANEL.row * s / 2, 15 * s, math.max(1, 1.6 * s)))
                end
            end
            hits[#hits + 1] = { x = P.body_x, y = y, w = P.body_w, h = ih, key = key, act = it.act }
        elseif it.kind == "note" then
            out[#out + 1] = label(P.body_x + PANEL.row_pad * s, y + (PANEL.row * s - 13.5 * s * 1.3) / 2,
                13.5 * s, F_TEXT, 600, PANEL_DIM, OPAQUE, "0", it.label)
        elseif it.kind == "divider" then
            out[#out + 1] = fill(PANEL_DIV, OPAQUE,
                rect_path(P.body_x + 8 * s, y + 7 * s, P.body_w - 16 * s, math.max(1, s)))
        elseif it.kind == "slidergroup" then
            local gy = y + PANEL.group_top * s + PANEL.label_top * s
            local gface = font_for(it.label, F_TEXT_BLACK)
            local gtrack = has_arabic(it.label) and "0" or string.format("%.2f", 1.54 * s)
            if state.rtl then
                out[#out + 1] = label_right(P.body_x + P.body_w - 10 * s,
                    gy + (PANEL.label_line * s - 11 * s * 1.3) / 2,
                    11 * s, gface, 800, PANEL_LABEL, OPAQUE, gtrack, it.label)
                out[#out + 1] = label(P.body_x + 10 * s,
                    gy + (PANEL.label_line * s - 11.5 * s * 1.3) / 2,
                    11.5 * s, font_for(it.value, F_TEXT_BLACK), 800, PANEL_VALUE, OPAQUE, "0",
                    value_text(it.value))
            else
                out[#out + 1] = label(P.body_x + 10 * s, gy + (PANEL.label_line * s - 11 * s * 1.3) / 2,
                    11 * s, gface, 800, PANEL_LABEL, OPAQUE, gtrack, it.label)
                out[#out + 1] = label_right(P.body_x + P.body_w - 10 * s,
                    gy + (PANEL.label_line * s - 11.5 * s * 1.3) / 2,
                    11.5 * s, font_for(it.value, F_TEXT_BLACK), 800, PANEL_VALUE, OPAQUE, "0", it.value)
            end
            local ty = gy + PANEL.label_line * s + PANEL.label_top * s + (PANEL.slider * s - 3 * s) / 2
            local track_x = P.body_x + 10 * s
            local track_w = P.body_w - 20 * s
            local v = math.max(0, math.min(1, it.frac or 0))
            out[#out + 1] = fill(TRACK, OPAQUE, rr_path(track_x, ty, track_w, 3 * s, 1.5 * s))
            local fill_x, fill_w = track_x, track_w * v
            if state.rtl then
                fill_x = track_x + track_w * (1 - v)
            end
            -- 9.3 A ranged slider hides its knob and paints the covered span
            -- as a lighter red band (rgba(240,68,82,.45) is &H8C over RED)
            -- instead of the solid played portion. The ticks stay put.
            local lo, hi
            if type(it.range) == "table" then
                lo = math.max(0, math.min(1, it.range[1] or 0))
                hi = math.max(0, math.min(1, it.range[2] or 0))
                if hi < lo then
                    lo, hi = hi, lo
                end
            end
            if lo then
                local bx = state.rtl and (track_x + track_w * (1 - hi)) or (track_x + track_w * lo)
                local bw = math.max(3 * s, track_w * (hi - lo))
                out[#out + 1] = fill(RED, 140, rr_path(bx, ty, bw, 3 * s, 1.5 * s))
            else
                if fill_w > 0 then
                    out[#out + 1] = fill(RED, OPAQUE, rr_path(fill_x, ty, math.max(3 * s, fill_w), 3 * s, 1.5 * s))
                end
                local kx = state.rtl and (track_x + track_w * (1 - v)) or (track_x + track_w * v)
                if not blit("knob", kx - 7 * s, ty + 1.5 * s - 7 * s, 14 * s, 14 * s) then
                    out[#out + 1] = fill("&H80000000", OPAQUE, circle_path(kx, ty + 1.5 * s + 1 * s, 6 * s))
                    out[#out + 1] = fill(WHITE, OPAQUE, circle_path(kx, ty + 1.5 * s, 6 * s))
                end
            end
            local tick_y = ty + PANEL.slider * s + 2 * s
            local count = #it.ticks
            for i, t in ipairs(it.ticks) do
                local frac = (i - 1) / math.max(1, count - 1)
                if state.rtl then frac = 1 - frac end
                local tx = track_x + track_w * frac
                if i == 1 and not state.rtl then
                    out[#out + 1] = label(tx, tick_y, 9.5 * s, F_TEXT_BOLD, 700, PANEL_DIM, OPAQUE, "0", t)
                elseif i == count and not state.rtl then
                    out[#out + 1] = label_right(tx, tick_y, 9.5 * s, F_TEXT_BOLD, 700, PANEL_DIM, OPAQUE, "0", t)
                else
                    out[#out + 1] = label_mid(tx, tick_y + 6 * s, 9.5 * s, F_TEXT_BOLD, 700, PANEL_DIM, OPAQUE, "0", t)
                end
            end
            hits[#hits + 1] = { x = track_x - 6 * s, y = ty - 8 * s, w = track_w + 12 * s,
                h = PANEL.slider * s + 16 * s, key = "slider" .. n, act = it.act, slider = true }
        elseif it.kind == "chipgroup" then
            local cy = y + PANEL.group_top * s
            if it.label then
                out[#out + 1] = label(P.body_x + 10 * s, cy + PANEL.label_top * s
                    + (PANEL.label_line * s - 11 * s * 1.3) / 2,
                    11 * s, font_for(it.label, F_TEXT_BLACK), 800, PANEL_LABEL, OPAQUE,
                    has_arabic(it.label) and "0" or string.format("%.2f", 1.54 * s), it.label)
                cy = cy + (PANEL.label_line + PANEL.label_top + 9) * s
            else
                cy = cy + 15 * s
            end
            local ckey = it.key or ("chip" .. n)
            local expanded = state.more_chips and state.more_chips[ckey]
            local more_w = PANEL.chip_w(PANEL.more_label, s)
            local reserve = expanded and 0 or (more_w + PANEL.chip_gap * s)
            local placed, overflow = PANEL.chip_place(it.chips, s, P.body_x + 10 * s,
                PANEL.chip_w_total * s, reserve, expanded and math.huge or 2)
            local step = (PANEL.chips + PANEL.chip_gap) * s
            local x0 = P.body_x + 10 * s
            -- Arabic reads from the right: the chips keep their order and
            -- their line breaks, and the row is mirrored inside the group.
            local function chip_x(logical_x, w)
                if state.rtl then
                    return x0 + PANEL.chip_w_total * s - (logical_x - x0) - w
                end
                return logical_x
            end
            for i, p in ipairs(placed) do
                PANEL.draw_chip(out, hits, p.c, chip_x(p.x, p.w),
                    cy + (p.line - 1) * step, PANEL.chips * s, s, ckey .. "_" .. i)
            end
            if overflow and not expanded then
                local last = placed[#placed]
                local mx, my = x0, cy + step
                if last and last.line == 2 then
                    mx = last.x + last.w + PANEL.chip_gap * s
                end
                mx = chip_x(mx, more_w)
                PANEL.draw_chip(out, hits, { label = PANEL.more_label, act = function()
                    state.more_chips = state.more_chips or {}
                    state.more_chips[ckey] = true
                end }, mx, my, PANEL.chips * s, s, ckey .. "_more")
            end
        elseif it.kind == "section" then
            out[#out + 1] = label(P.body_x + 10 * s, y + 9 * s, 9 * s,
                font_for(it.label, F_TEXT_BLACK), 800, PANEL_LABEL, OPAQUE,
                has_arabic(it.label) and "0" or string.format("%.2f", 1.62 * s), it.label)
            local ry = y + 24 * s
            for _, r in ipairs(it.rows) do
                out[#out + 1] = label(P.body_x + 10 * s, ry + (24 * s - 11 * s * 1.3) / 2,
                    11 * s, F_TEXT, 600, PANEL_DIM, OPAQUE, "0", r[1])
                out[#out + 1] = label_right(P.body_x + P.body_w - 10 * s, ry + (24 * s - 11.5 * s * 1.3) / 2,
                    11.5 * s, font_for(r[2], F_TEXT_BOLD), 700, r.warn and RED or PANEL_VALUE, OPAQUE,
                    string.format("%.2f", 0.02 * 11.5 * s), value_text(ltr(r[2])))
                ry = ry + 24 * s
            end
        elseif it.kind == "footer" then
            out[#out + 1] = label(P.body_x + 10 * s, y + (PANEL.row * s - 11 * s * 1.3) / 2,
                11 * s, F_TEXT_BOLD, 700, PANEL_DIM, OPAQUE, string.format("%.2f", 0.66 * s), it.label)
            out[#out + 1] = label_right(P.body_x + P.body_w - 10 * s, y + (PANEL.row * s - 12 * s * 1.3) / 2,
                12 * s, F_TEXT_BLACK, 800, it.warn and RED or PANEL_DIM, OPAQUE, "0", it.value)
        elseif it.kind == "thumb" then
            -- The plate is always there; a supplied thumbnail is blitted over
            -- it, because an image can only sit above this layer, not under.
            -- A real still needs the app to hand over raw RGBA and its size,
            -- because overlay-add takes pixels, not a JPEG. Until that exists
            -- the plate stands in rather than a torn image, and it reads as a
            -- placeholder: a soft vertical ramp from the panel fill down to
            -- near black, one pixel row at a time so there is no banding.
            if it.path then
                blit_rgba("thumb", it.path, it.path_w, it.path_h, P.x, y, P.w, ih)
            end
            local rows = math.max(1, math.floor(ih))
            for i = 0, rows - 1 do
                local t = (i + 0.5) / rows
                local a = math.floor(0.5 + 255 - (255 - 18) * (t ^ 1.1))
                out[#out + 1] = fill("&H00000000", a, rect_path(P.x, P.y + i, P.w, 1))
            end
        elseif it.kind == "cardbody" then
            local bx = P.body_x
            local bw = P.body_w
            local cy = y + 11 * s
            -- The card's text follows the reading direction, like every panel.
            local function line_left(text_x, ty, size, font, weight, color, track, text)
                -- The face follows the string, not the bar's language: the app
                -- owns the copy and may send Arabic in an English UI.
                font = font_for(text, font)
                if has_arabic(text) then
                    track = "0"
                end
                if state.rtl then
                    return label_right(text_x + bw, ty, size, font, weight, color, OPAQUE, track, text)
                end
                return label(text_x, ty, size, font, weight, color, OPAQUE, track, text)
            end
            if it.eyebrow and #it.eyebrow > 0 then
                out[#out + 1] = line_left(bx, cy, 9 * s, F_TEXT_BLACK, 800, RED,
                    has_arabic(it.eyebrow) and "0" or string.format("%.2f", 1.62 * s), it.eyebrow)
                cy = cy + 9 * s + 7 * s
            end
            if it.title and #it.title > 0 then
                out[#out + 1] = line_left(bx, cy, 13.5 * s, F_TEXT_BOLD, 700, IVORY,
                    string.format("%.2f", -0.135 * s), it.title)
                cy = cy + 13.5 * s + 6 * s
            end
            if it.meta and #it.meta > 0 then
                out[#out + 1] = line_left(bx, cy, 10 * s, F_TEXT, 600, PANEL_DIM, "0", it.meta)
                cy = cy + 10 * s + 10 * s
            end
            local bh = 30 * s
            local btn_w = it.button and (text_width(it.button, 11.5 * s) + 24 * s + 11 * s + 6 * s) or 0
            -- The primary action is a filled button, and the app's filled
            -- primary is red2 (#B92D40), not the signal red.
            local btn_x = state.rtl and (bx + bw - btn_w) or bx
            if it.button then
            out[#out + 1] = fill(RED2, OPAQUE, rr_path(btn_x, cy, btn_w, bh, 8 * s))
            if state.rtl then
                out[#out + 1] = fill(WHITE, OPAQUE, poly_path({
                    { btn_x + btn_w - 12 * s, cy + 8 * s }, { btn_x + btn_w - 21 * s, cy + bh / 2 },
                    { btn_x + btn_w - 12 * s, cy + bh - 8 * s } }))
                out[#out + 1] = label_right(btn_x + btn_w - 12 * s - 11 * s - 6 * s,
                    cy + (bh - 11.5 * s * 1.3) / 2, 11.5 * s, F_TEXT_BOLD, 700, WHITE, OPAQUE, "0", it.button)
            else
                out[#out + 1] = fill(WHITE, OPAQUE, poly_path({
                    { btn_x + 12 * s, cy + 8 * s }, { btn_x + 21 * s, cy + bh / 2 }, { btn_x + 12 * s, cy + bh - 8 * s } }))
                out[#out + 1] = label(btn_x + 12 * s + 11 * s + 6 * s, cy + (bh - 11.5 * s * 1.3) / 2,
                    11.5 * s, F_TEXT_BOLD, 700, WHITE, OPAQUE, "0", it.button)
            end
            -- The countdown never moves the button: the button is sized by its
            -- own label, and a countdown that will not fit beside it is dropped
            -- rather than allowed to push it. "12s" and "9s" must land the same
            -- button.
            if it.countdown and #it.countdown > 0 then
                local cd_w = text_width(it.countdown, 10 * s)
                if btn_w + 8 * s + cd_w <= bw then
                    if state.rtl then
                        out[#out + 1] = label(bx, cy + (bh - 10 * s * 1.3) / 2,
                            10 * s, F_TEXT_BOLD, 700, PANEL_DIM, OPAQUE, "0", it.countdown)
                    else
                        out[#out + 1] = label_right(bx + bw, cy + (bh - 10 * s * 1.3) / 2,
                            10 * s, F_TEXT_BOLD, 700, PANEL_DIM, OPAQUE, "0", it.countdown)
                    end
                end
            end
            end
            if it.act then
                hits[#hits + 1] = { x = btn_x, y = cy, w = btn_w, h = bh, key = "upnext" .. n, act = it.act }
            end
            local pg = tonumber(it.progress) or 0
            local py = P.y + P.h - 2 * s
            out[#out + 1] = fill("&HB0000000", OPAQUE, rect_path(P.x, py, P.w, 2 * s))
            if pg > 0 then
                local pw = P.w * math.max(0, math.min(1, pg))
                local px = state.rtl and (P.x + P.w - pw) or P.x
                out[#out + 1] = fill(RED, OPAQUE, rect_path(px, py, pw, 2 * s))
            end
        elseif it.kind == "countrow" then
            local key = "count" .. n
            if state.hover_panel == key then
                out[#out + 1] = fill(PANEL_HOVER, OPAQUE,
                    rr_path(P.body_x, y + 1 * s, P.body_w, ih - 2 * s, PANEL.row_radius * s))
            end
            out[#out + 1] = label(P.body_x + PANEL.row_pad * s, y + (ih - 13.5 * s * 1.3) / 2,
                13.5 * s, F_TEXT, 600, IVORY, OPAQUE, "0", it.label)
            local dir = state.rtl and -1 or 1
            local chx = state.rtl and (P.body_x + PANEL.row_pad * s + 3 * s)
                or (P.body_x + P.body_w - PANEL.row_pad * s - 9 * s)
            local cy = y + ih / 2
            out[#out + 1] = fill(PANEL_DIM, OPAQUE, poly_path({
                { chx, cy - 5 * s }, { chx + dir * 6 * s, cy }, { chx, cy + 5 * s } }))
            hits[#hits + 1] = { x = P.body_x, y = y, w = P.body_w, h = ih, key = key, act = it.act }
        elseif it.kind == "cells" then
            local cols = 2
            local cell_h = ((CH and CH.cell) or PANEL.cell) * s
            local cell_pad = ((CH and CH.cell_pad) or PANEL.cell_pad) * s
            local cell_radius = ((CH and CH.cell_radius) or 10) * s
            local cell_w = (P.body_w - PANEL.cell_gap * s) / cols
            for i, c in ipairs(it.cells) do
                local col = (i - 1) % cols
                local rowi = math.floor((i - 1) / cols)
                if state.rtl then col = cols - 1 - col end
                local cx = P.body_x + col * (cell_w + PANEL.cell_gap * s)
                local cy = y + rowi * (cell_h + PANEL.cell_gap * s)
                local key = "cell" .. i
                if state.hover_panel == key then
                    out[#out + 1] = fill(PANEL_HOVER, OPAQUE,
                        rr_path(cx, cy, cell_w, cell_h, cell_radius))
                end
                local icon_sz = ((CH and CH.icon) or 17) * s
                local icon_x = state.rtl and (cx + cell_w - cell_pad - icon_sz)
                    or (cx + cell_pad)
                local icon_y = cy + (cell_h - icon_sz) / 2
                if not blit("i_" .. c.icon, icon_x, icon_y, icon_sz, icon_sz) then
                    draw_cell_icon(out, c.icon, icon_x, icon_y, s)
                end
                local label_x = state.rtl and (icon_x - 9 * s) or (icon_x + icon_sz + 9 * s)
                local label_sz = ((CH and CH.cell_label) or 13.5) * s
                if state.rtl then
                    out[#out + 1] = label_right(label_x, cy + (cell_h - label_sz * 1.3) / 2,
                        label_sz, F_TEXT, 600, IVORY, OPAQUE, "0", c.label)
                else
                    out[#out + 1] = label(label_x, cy + (cell_h - label_sz * 1.3) / 2,
                        label_sz, F_TEXT, 600, IVORY, OPAQUE, "0", c.label)
                end
                local value_sz = ((CH and CH.cell_value) or 11.5) * s
                local val_x = state.rtl and (cx + cell_pad) or (cx + cell_w - cell_pad)
                out[#out + 1] = label_right(val_x, cy + (cell_h - value_sz * 1.3) / 2,
                    value_sz, F_TEXT_BOLD, 700, PANEL_VALUE, OPAQUE, "0", c.value)
                hits[#hits + 1] = { x = cx, y = cy, w = cell_w, h = cell_h, key = key, act = c.act }
            end
        end
        P.cursor = P.cursor + ih
    end
    state.panel_box = { x = P.x, y = P.y, w = P.w, h = P.h }
    state.panel_hits = hits
    return out
end

-- The hit rects the panel just drew, so the pointer and the drawing can
-- never disagree about where a row is.
local function panel_hit_at(px, py)
    for _, h in ipairs(state.panel_hits or {}) do
        if px >= h.x and px <= h.x + h.w and py >= h.y and py <= h.y + h.h then
            return h
        end
    end
    return nil
end

local function inside_panel(px, py)
    local b = state.panel_box
    return b ~= nil and px >= b.x and px <= b.x + b.w and py >= b.y and py <= b.y + b.h
end

local function close_panel()
    if state.panel then
        state.panel = nil
        state.panel_kind = nil
        state.hover_panel = nil
        state.held_slider = nil
        return true
    end
    return false
end

local function open_panel(kind)
    if state.panel == kind then
        close_panel()
        return
    end
    state.panel = kind
    state.panel_kind = kind
    state.hover_panel = nil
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

local function draw_prev_glyph(M, box, color, alpha)
    local cx, cy = box.x + box.w / 2, Y(M, box.y + box.h / 2)
    local s = M.icon_glyph * 0.5
    local out = {}
    out[#out + 1] = fill(color, alpha, poly_path({
        { cx + s * 0.75, cy - s },
        { cx - s * 0.05, cy },
        { cx + s * 0.75, cy + s },
    }))
    out[#out + 1] = fill(color, alpha, rect_path(cx - s * 0.25 - math.max(2 * M.s, 2), cy - s, math.max(2 * M.s, 2), s * 2))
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
    -- Arabic fills the rail from the right, and the pointer reads the same
    -- rail it seeks on: rail_x is the only place that decides which end zero
    -- is at, for the fill, the buffer, the ticks and the knob alike.
    local function rail_x(frac)
        return state.rtl and (t.x + t.w * (1 - frac)) or (t.x + t.w * frac)
    end
    out[#out + 1] = fill(TRACK, OPAQUE, rr_path(t.x, Y(M, t.y + t.h), t.w, t.h, t.h / 2))
    if state.cache_time and state.duration > 0 then
        local bp = math.min(1, math.max(0, state.cache_time / state.duration))
        if bp > p then
            out[#out + 1] = fill(BUF, OPAQUE,
                rr_path(rail_x(bp), Y(M, t.y + t.h), t.w * (bp - p), t.h, t.h / 2))
        end
    end
    if p > 0 then
        -- A very small progress keeps a pill's width, anchored at the end it
        -- grows from: the left in English, the right in Arabic.
        local played_w = math.max(t.h, t.w * p)
        out[#out + 1] = fill(RED, OPAQUE,
            rr_path(state.rtl and (t.x + t.w - played_w) or t.x, Y(M, t.y + t.h),
                played_w, t.h, t.h / 2))
    end
    -- Chapter ticks, when the file has chapters.
    if state.chapters and #state.chapters > 1 and state.duration > 0 then
        for _, ch in ipairs(state.chapters) do
            if ch.time > 0 then
                local cx = rail_x(math.min(1, ch.time / state.duration))
                local a = (state.hover == "track") and OPAQUE or 0x66
                out[#out + 1] = fill(CHAP, a, rect_path(cx, Y(M, t.y + t.h + 3 * M.s), math.max(1, M.s), t.h + 6 * M.s))
            end
        end
    end
    local knob_r = (state.hover == "track" or state.held == "track") and M.knob / 2 + 2 * M.s or M.knob / 2
    out[#out + 1] = fill(WHITE, OPAQUE, circle_path(rail_x(p), Y(M, t.y + t.h / 2), knob_r))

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
        esc(ltr("-" .. fmt_time(remain, hours))))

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

    -- Tier C drops the speed chip: the More sheet is the route to speed there,
    -- and the dot on the More button is the cue that speed is not 1.0x. The
    -- chip is drawn only when the tier has one.
    local chip = M.chip_box
    if chip then
        local speed_text = string.format("%.1fx", state.speed or 1.0)
        out[#out + 1] = fill(CHIPBG, OPAQUE, rr_path(chip.x, Y(M, chip.y + chip.h), chip.w, chip.h, 11 * M.s))
        out[#out + 1] = label_mid(chip.x + chip.w / 2, Y(M, chip.y + chip.h / 2), M.chip_size,
            F_TEXT_BOLD, 700, WHITE, hovered("speed") and OPAQUE or 0x22, "0", speed_text)
    end

    -- The episode pair. A button with nothing behind it is not drawn as
    -- live: at the first episode prev dims, at the last next dims, and
    -- neither can be clicked in that state.
    if M.prev_box then
        local can_prev = (state.playlist_pos or 0) > 0
        if can_prev and hovered("prev") then out[#out + 1] = hover_disc(M.prev_box) end
        out[#out + 1] = draw_prev_glyph(M, M.prev_box, WHITE,
            (can_prev and (hovered("prev") and OPAQUE or 0x33)) or 0x55)
    end
    if M.next_box then
        local can_next = state.playlist_count > state.playlist_pos + 1
        if can_next and hovered("next") then out[#out + 1] = hover_disc(M.next_box) end
        out[#out + 1] = draw_next_glyph(M, M.next_box, WHITE,
            (can_next and (hovered("next") and OPAQUE or 0x33)) or 0x55)
    end

    if hovered("fs") then out[#out + 1] = hover_disc(M.fs_box) end
    out[#out + 1] = draw_fullscreen_glyph(M, M.fs_box, WHITE, hovered("fs") and OPAQUE or 0x33)

    -- More: the entry point to the More sheet, left end of the right cluster.
    local mb = M.more_box
    if state.panel == "more" then
        out[#out + 1] = fill("&HDBFFFFFF", OPAQUE, rr_path(mb.x, Y(M, mb.y + mb.h), mb.w, mb.h, mb.w / 2))
    elseif hovered("more") then
        out[#out + 1] = hover_disc(mb)
    end
    local dot = M.more_dot
    local gap = M.more_dot_gap
    local mid_x = mb.x + mb.w / 2
    local mid_y = Y(M, mb.y + mb.h / 2)
    for i = -1, 1 do
        out[#out + 1] = fill(WHITE, OPAQUE,
            circle_path(mid_x + i * (dot + gap), mid_y, dot / 2))
    end
    if modified() then
        local inset = M.tier == "C" and 7 * M.s or 8 * M.s
        out[#out + 1] = fill(RED, OPAQUE,
            circle_path(mb.x + mb.w - inset, Y(M, mb.y + mb.h) + inset, 2 * M.s))
    end

    -- The panel is part of the same overlay, drawn last so it sits over the
    -- bar and the picture.
    if state.panel then
        for _, line in ipairs(draw_panel(M)) do
            out[#out + 1] = line
        end
    else
        state.panel_hits = nil
        state.panel_box = nil
        if state.blits and next(state.blits) then
            clear_blits()
        end
        -- Hovering an episode button opens the same card the up-next panel
        -- draws, carrying that episode: one card, so the two cannot disagree.
        if state.hover_ep then
            state.panel = "preview"
            for _, line in ipairs(draw_panel(M)) do
                out[#out + 1] = line
            end
            state.panel = nil
            state.panel_hits = nil
            state.panel_box = nil
        end
    end

    return table.concat(out, "\n")
end

-- ---------------------------------------------------------------- error
-- States spec section 5. Card 400 x 236 centred horizontally with its top at
-- 269 on the sheet's frame, a 46% veil over the picture, and the bar left
-- live underneath so the viewer can still scrub or leave.
local ERR = {
    w = 400, h = 236, top = 269, radius = 18, pad = 24,
    plate = 44, plate_radius = 12, plate_gap = 16,
    title = 17, title_gap = 8, body = 13, body_gap = 20, body_line = 1.5,
    btn_h = 36, btn_radius = 10, btn_gap = 10, btn_pad = 17, btn_label = 12.5,
}
local ERR_BG = "&H1A101012"        -- rgba(16,16,18,.9)
local ERR_BD = "&HE6FFFFFF"        -- rgba(255,255,255,.1)
local ERR_PLATE = "&HE05244F0"     -- rgba(240,68,82,.12)
local ERR_BODY = "&H66EEEEF2"      -- rgba(242,238,238,.6)
local ERR_GHOST = "&HEEFFFFFF"     -- rgba(255,255,255,.07)
local ERR_GHOST_BD = "&HDCFFFFFF"  -- rgba(255,255,255,.14)
local VEIL = 0x75                  -- 46% black

local function wrap_lines(text, size, max_w, max_lines)
    local lines = {}
    local line = ""
    for word in tostring(text or ""):gmatch("%S+") do
        local try = (line == "") and word or (line .. " " .. word)
        if text_width(try, size) <= max_w or line == "" then
            line = try
        else
            lines[#lines + 1] = line
            line = word
            if #lines == max_lines then
                break
            end
        end
    end
    if line ~= "" and #lines < max_lines then
        lines[#lines + 1] = line
    end
    return lines
end

local function error_box(M)
    local s = M.s
    local w = ERR.w * s
    local x = M.left + math.floor((M.fw - w) / 2)
    local y = state.oy + math.floor(ERR.top * s)
    return { x = x, y = y, w = w, h = ERR.h * s, s = s }
end

local function draw_error_veil(M)
    return { fill("&H00000000", VEIL, rect_path(M.left, state.oy, M.fw, M.fh)) }
end

local function draw_error_card(M)
    local e = state.error
    local B = error_box(M)
    local s = B.s
    local out = {}
    local hits = {}

    local sh = { { 3, 0xE8 }, { 6, 0xEF }, { 9, 0xF4 }, { 12, 0xF8 } }
    for _, l in ipairs(sh) do
        local grow = l[1] * s
        out[#out + 1] = fill(BLACK, l[2],
            rr_path(B.x - grow, B.y + grow, B.w + grow * 2, B.h + grow * 2, ERR.radius * s + grow))
    end
    out[#out + 1] = fill(ERR_BG, OPAQUE, rr_path(B.x, B.y, B.w, B.h, ERR.radius * s))
    out[#out + 1] = stroke(ERR_BD, OPAQUE, math.max(1, round(s)), rr_path(B.x, B.y, B.w, B.h, ERR.radius * s))

    local rtl = state.rtl
    local pad = ERR.pad * s
    local plate_x = rtl and (B.x + B.w - pad - ERR.plate * s) or (B.x + pad)
    local plate_y = B.y + pad
    out[#out + 1] = fill(ERR_PLATE, OPAQUE, rr_path(plate_x, plate_y, ERR.plate * s, ERR.plate * s, ERR.plate_radius * s))
    -- The alert triangle: an outlined equilateral with its stem and dot, drawn
    -- as shapes so no font has to carry it.
    local tcx = plate_x + ERR.plate * s / 2
    local tcy = plate_y + ERR.plate * s / 2
    local tr = 11 * s
    local tri = {
        { tcx, tcy - tr },
        { tcx + tr * 0.92, tcy + tr * 0.72 },
        { tcx - tr * 0.92, tcy + tr * 0.72 },
    }
    out[#out + 1] = fill(RED, OPAQUE, poly_path(tri))
    out[#out + 1] = fill(ERR_BG, OPAQUE, poly_path({
        { tcx, tcy - tr * 0.52 },
        { tcx + tr * 0.46, tcy + tr * 0.38 },
        { tcx - tr * 0.46, tcy + tr * 0.38 },
    }))
    out[#out + 1] = fill(RED, OPAQUE, rect_path(tcx - 1 * s, tcy - tr * 0.22, math.max(1, 2 * s), tr * 0.42))
    out[#out + 1] = fill(RED, OPAQUE, circle_path(tcx, tcy + tr * 0.26, math.max(1, 1.4 * s)))

    local text_x = rtl and (B.x + B.w - pad) or (B.x + pad)
    local function line(text, ty, size, font, weight, color, track)
        font = font_for(text, font)
        if has_arabic(text) then
            track = "0"
        end
        if rtl then
            return label_right(text_x, ty, size, font, weight, color, OPAQUE, track or "0", text)
        end
        return label(text_x, ty, size, font, weight, color, OPAQUE, track or "0", text)
    end

    local cy = plate_y + ERR.plate * s + ERR.plate_gap * s
    local title = e.title or (rtl and "\216\170\217\136\217\130\217\129\32\216\167\217\132\216\170\216\180\216\186\217\138\217\132" or "Playback stopped")
    out[#out + 1] = line(title, cy, ERR.title * s, F_TEXT_BOLD, 700, IVORY)
    cy = cy + ERR.title * s * 1.3 + ERR.title_gap * s

    -- Two facts, as the sheet asks: nothing was lost, and when it stopped.
    -- The app owns the timestamp; without one the sentence stands alone.
    local stopped = e.time or e.stopped_at
    local body = e.body
    if not body or body == "" then
        if rtl then
            body = "\217\132\217\133\32\217\138\216\182\217\138\216\185\32\216\180\217\138\216\161\46\32\216\170\217\136\217\130\217\129\32\216\167\217\132\216\168\216\171" .. (stopped and (" \216\185\217\134\216\175 " .. tostring(stopped)) or "") .. "."
        else
            body = "Nothing was lost. The stream stopped" .. (stopped and (" at " .. tostring(stopped)) or "") .. "."
        end
    end
    if body and body ~= "" then
        local body_w = B.w - pad * 2
        for _, l in ipairs(wrap_lines(body, ERR.body * s, body_w, 2)) do
            out[#out + 1] = line(l, cy, ERR.body * s, F_TEXT, 500, ERR_BODY)
            cy = cy + ERR.body * s * ERR.body_line
        end
        cy = cy + ERR.body_gap * s
    end

    -- Buttons, primary first in reading order.
    local bh = ERR.btn_h * s
    local primary = e.primary or (rtl and "\216\165\216\185\216\167\216\175\216\169\32\216\167\217\132\217\133\216\173\216\167\217\136\217\132\216\169" or "Try again")
    local ghost = e.ghost or (rtl and "\216\167\217\132\216\177\216\172\217\136\216\185\32\217\132\217\132\216\170\217\129\216\167\216\181\217\138\217\132" or "Back to details")
    local pw = text_width(primary, ERR.btn_label * s) + ERR.btn_pad * 2 * s
    local gw = text_width(ghost, ERR.btn_label * s) + ERR.btn_pad * 2 * s
    local by = B.y + B.h - pad - bh
    local px
    if rtl then
        px = B.x + B.w - pad - pw
    else
        px = B.x + pad
    end
    out[#out + 1] = fill(RED2, OPAQUE, rr_path(px, by, pw, bh, ERR.btn_radius * s))
    out[#out + 1] = label_mid(px + pw / 2, by + (bh - ERR.btn_label * s * 1.3) / 2, ERR.btn_label * s, font_for(primary, F_TEXT_BOLD), 700, WHITE, OPAQUE, "0", primary)
    hits[#hits + 1] = { x = px, y = by, w = pw, h = bh, key = "error_retry" }
    local gx = rtl and (px - ERR.btn_gap * s - gw) or (px + pw + ERR.btn_gap * s)
    out[#out + 1] = fill(ERR_GHOST, OPAQUE, rr_path(gx, by, gw, bh, ERR.btn_radius * s))
    out[#out + 1] = stroke(ERR_GHOST_BD, OPAQUE, math.max(1, round(s)), rr_path(gx, by, gw, bh, ERR.btn_radius * s))
    out[#out + 1] = label_mid(gx + gw / 2, by + (bh - ERR.btn_label * s * 1.3) / 2, ERR.btn_label * s, font_for(ghost, F_TEXT_BOLD), 700, IVORY, OPAQUE, "0", ghost)
    hits[#hits + 1] = { x = gx, y = by, w = gw, h = bh, key = "error_ghost" }

    state.error_hits = hits
    return out
end

-- ------------------------------------------------------------- buffering
-- States spec section 4: a pill 140 x 44 centred horizontally with its top at
-- 44% of the frame height, because a bare ring disappears into a bright shot.
-- The sheet's worked value is 374 on an 850-tall frame (374 / 850 = 0.44), so
-- the rule is the percentage, not the pixel: at our 900-tall tier A frame the
-- top lands at 396.
local BUFFER = {
    w = 140, h = 44, radius = 22, top = 0.44,
    ring = 20, stroke = 2.5, gap = 11, pad_x = 16,
    sweep = 96, lead = 24,
}
local BUFFER_BG = "&H610C0C0E"     -- rgba(12,12,14,.62)
local BUFFER_BD = "&HE6FFFFFF"     -- rgba(255,255,255,.1)
local BUFFER_TRACK = "&HC7FFFFFF"  -- rgba(255,255,255,.22)
local BUFFER_TEXT = "&H38EEEEF2"   -- rgba(242,238,238,.78)

local function draw_buffering(M)
    local s = M.s
    local out = {}
    local rtl = state.rtl
    local text = rtl and "\216\172\216\167\216\177\217\141\32\216\167\217\132\216\170\216\173\217\133\217\138\217\132"
        or "BUFFERING"
    local size = rtl and 12 * s or 10.5 * s
    local track = rtl and 0 or 0.18 * size
    -- The sheet's 140 is a floor, not a cage: "BUFFERING" at 10.5 px Black with
    -- .18 em tracking measures 108 px, so 16 + 20 + 11 + 108 + 16 = 171. A pill
    -- that clips its own label is worse than a wider pill, so the width follows
    -- the label and stays 140 when the label fits.
    local text_w = text_width(text, size) + track * #text
    local w = math.max(BUFFER.w * s, BUFFER.pad_x * 2 * s + BUFFER.ring * s + BUFFER.gap * s + text_w)
    local h = BUFFER.h * s
    local x = M.left + math.floor((M.fw - w) / 2)
    local y = state.oy + math.floor(M.fh * BUFFER.top)
    -- Shadow 0 16 40 rgba(0,0,0,.5): the house rule, a short stack of
    -- low-alpha rounded rects, never a pre-rendered image.
    local sh = { { 2, 0xE8 }, { 5, 0xEF }, { 8, 0xF4 }, { 11, 0xF8 } }
    for _, l in ipairs(sh) do
        local grow = l[1] * s
        out[#out + 1] = fill(BLACK, l[2],
            rr_path(x - grow, y + grow, w + grow * 2, h + grow * 2, BUFFER.radius * s + grow))
    end
    out[#out + 1] = fill(BUFFER_BG, OPAQUE, rr_path(x, y, w, h, BUFFER.radius * s))
    out[#out + 1] = stroke(BUFFER_BD, OPAQUE, math.max(1, round(s)), rr_path(x, y, w, h, BUFFER.radius * s))

    local cy = y + h / 2
    local rr = BUFFER.ring * s / 2
    local th = BUFFER.stroke * s
    local ring_cx = rtl and (x + w - BUFFER.pad_x * s - rr) or (x + BUFFER.pad_x * s + rr)
    out[#out + 1] = fill(BUFFER_TRACK, OPAQUE, arc_path(ring_cx, cy, rr, rr - th, 0, math.pi * 2))
    -- The arc spins; a still frame has its leading edge at 24 degrees, which
    -- is the pose the sheet draws.
    local lead = math.rad(BUFFER.lead + (state.buffer_phase or 0) * 360)
    local tail = lead - math.rad(BUFFER.sweep)
    out[#out + 1] = fill(RED, OPAQUE, arc_path(ring_cx, cy, rr, rr - th, tail, lead))

    local font = rtl and F_ARABIC or F_TEXT_BLACK
    -- fsp is in pixels: .18 em at this size, not .18 px.
    local tracking = rtl and "0" or string.format("%.2f", 0.18 * size)
    local tx
    if rtl then
        tx = x + w - BUFFER.pad_x * s - BUFFER.ring * s - BUFFER.gap * s
        out[#out + 1] = label_right(tx, cy - size * 1.3 / 2, size, font, 800, BUFFER_TEXT, OPAQUE, tracking, text)
    else
        tx = x + BUFFER.pad_x * s + BUFFER.ring * s + BUFFER.gap * s
        out[#out + 1] = label(tx, cy - size * 1.3 / 2, size, font, 800, BUFFER_TEXT, OPAQUE, tracking, text)
    end
    return out
end

-- Spec 6: a panel or card on the leading side pushes the subtitle block away,
-- 600 window px. sub-ass-style-overrides margins are in the subtitle script's
-- own units, not window pixels, so the app sends the pair that converts them:
-- `caption-space {"script_w":N,"video_w":M}`. Absence is not zero: an embedded
-- track, a URL track and an SRT send nothing at all, and the inset stays off
-- for them rather than guessing a PlayRes.
-- Spec 6: a panel or card on the leading side pushes the subtitle block away,
-- 600 window px. sub-ass-style-overrides margins are in the subtitle script's
-- own units, not window pixels, so the app sends `caption-space
-- {"script_w":N,"video_w":M}` and the bar converts. Absence is not zero: an
-- embedded track, a URL track and an SRT send nothing, and the inset stays off
-- for them rather than guessing a PlayRes.
local CAPTION = { inset = 600 }

-- The video's own rectangle inside the window: the coded aspect fitted into
-- the OSD area, which is what libass scales the script onto. Not the window:
-- a pillarboxed picture leaves the rect narrower, and dividing by the window
-- would over-inset by exactly the pillar width.
CAPTION.video_w = function()
    local fw, fh = state.fw, state.fh
    if fw <= 0 or fh <= 0 then
        return 0
    end
    local vw = state.stat and state.stat.w or 0
    local vh = state.stat and state.stat.h or 0
    if vw <= 0 or vh <= 0 then
        return fw
    end
    return math.min(fw, fh * (vw / vh))
end

CAPTION.want = function()
    local sp = state.caption_space
    if not state.panel or type(sp) ~= "table" then
        return ""
    end
    local sw = tonumber(sp.script_w)
    local shown_w = CAPTION.video_w()
    if not sw or sw <= 0 or not shown_w or shown_w <= 0 then
        return ""
    end
    local units = round(CAPTION.inset * sw / shown_w)
    if state.rtl then
        return "MarginL=" .. units .. ",Alignment=3"
    end
    return "MarginR=" .. units
end

CAPTION.sync = function()
    local want = CAPTION.want()
    if state.caption_inset == want then
        return
    end
    state.caption_inset = want
    mp.set_property("sub-ass-style-overrides", want)
end

local function render()
    CAPTION.sync()
    if state.fw <= 0 or state.fh <= 0 then
        return
    end
    state.blits_used = {}
    local parts = {}
    -- The veil goes under the bar: the sheet keeps the bar live so the viewer
    -- can still scrub or leave while the card is up.
    if state.error then
        for _, line in ipairs(draw_error_veil(metrics())) do
            parts[#parts + 1] = line
        end
    end
    if state.visible then
        parts[#parts + 1] = draw_bar()
    end
    if state.error then
        for _, line in ipairs(draw_error_card(metrics())) do
            parts[#parts + 1] = line
        end
    end
    -- The pill is not part of the bar: it shows whether or not the bar is up.
    if state.buffering then
        for _, line in ipairs(draw_buffering(metrics())) do
            parts[#parts + 1] = line
        end
    end
    clear_blits(state.blits_used)
    local data = table.concat(parts, "\n")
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
-- Proof only: a comma list of panels to capture before the bar shot, and a
-- quality list for the app-fed panel (the app sends the real one).
local proof_panels = os.getenv("MIVO_BAR_PROOF_PANELS")
local proof_qualities = os.getenv("MIVO_BAR_PROOF_QUALITIES")
-- The app owns the next episode; the proof feeds the card so it can be judged
-- before the app is wired to send one.
local proof_upnext = os.getenv("MIVO_BAR_PROOF_UPNEXT")
local proof_buffering = os.getenv("MIVO_BAR_PROOF_BUFFERING")
local proof_episodes = os.getenv("MIVO_BAR_PROOF_EPISODES")
local proof_hover = os.getenv("MIVO_BAR_PROOF_HOVER")
local proof_still = os.getenv("MIVO_BAR_PROOF_STILL")
local proof_arabic = os.getenv("MIVO_BAR_PROOF_ARABIC")
local proof_error = os.getenv("MIVO_BAR_PROOF_ERROR")
local proof_caption = os.getenv("MIVO_BAR_PROOF_CAPTION")
local proof_dump = os.getenv("MIVO_BAR_PROOF_DUMP")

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

-- "window" is the only mode that carries the OSD, which is where the bar
-- lives; it is scaled to the window, not to the video.
local function shot_to(path)
    state.visible = true
    state.fad_in = 0
    state.fad_out = 0
    render()
    -- Force one full overlay update before the capture. A panel that has just
    -- appeared can be captured while mpv still holds the previous OSD surface,
    -- and the band that has not been repainted shows the video instead: the
    -- picture is then not the string, which is what the English text-fitting
    -- frame showed while its own dump was correct.
    osd.data = nil
    render()
    -- A frame that does not draw is a string that did not draw: keep the exact
    -- overlay beside the shot so the next reader can see what libass was given
    -- rather than guess at it.
    if proof_dump then
        local f = io.open(path .. ".ass", "w")
        if f then
            f:write(osd.data or "")
            f:close()
        end
    end
    local mode = "window"
    mp.command_native({ "screenshot-to-file", path, mode })
    local size = file_size(path)
    if size <= 0 then
        mode = "subtitles"
        mp.command_native({ "screenshot-to-file", path, mode })
        size = file_size(path)
    end
    return size, mode
end

local function take_proof_shot()
    local shot = proof_shot
    local size, mode = shot_to(shot)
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
        -- The bar reads what the app sends with its own decoder, because the
        -- libmpv build the app ships has no mp.utils. A decoder that breaks
        -- empties every panel silently, so the proof checks it every run.
        json_selftest = (function()
            local v = json_decode('{"t":"ok","n":0.62,"a":[1,2],"b":true}')
            if type(v) == "table" and v.t == "ok" and v.n == 0.62 and #v.a == 2 and v.b == true then
                return "ok"
            end
            return "bad"
        end)(),
        -- The card's copy comes from the app; an empty card in the shot is a
        -- channel failure, not a styling choice.
        upnext_title = (state.upnext and state.upnext.title) or "",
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

-- The pill shows while mpv is filling its cache. The bar can read that
-- itself (`paused-for-cache`), so this one needs no app work; the app can also
-- drive it with `script-message-to mivo_bar buffering 1`.
local BUFFER_SPIN = 0.09
local buffer_timer = nil
local function buffer_spin()
    buffer_timer = nil
    if not state.buffering then
        return
    end
    state.buffer_phase = ((state.buffer_phase or 0) + 0.06) % 1
    render()
    buffer_timer = mp.add_timeout(BUFFER_SPIN, buffer_spin)
end
local function set_buffering(on)
    on = on and true or false
    if state.buffering == on then
        return
    end
    state.buffering = on
    if on then
        if not buffer_timer then
            buffer_timer = mp.add_timeout(BUFFER_SPIN, buffer_spin)
        end
    elseif buffer_timer then
        buffer_timer:kill()
        buffer_timer = nil
    end
    render()
end
mp.observe_property("paused-for-cache", "bool", function(_, v)
    set_buffering(v)
end)
mp.register_script_message("buffering", function(v)
    local t = tostring(v):lower()
    set_buffering(t == "1" or t == "true" or t == "on")
end)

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
    state.sid = (type(v) == "number") and v or nil
    -- A new track's script has its own resolution, and it may have none: the
    -- old number must not outlive the track it described.
    state.caption_space = nil
    state.sub_lang = nil
    if state.sid then
        for _, tr in ipairs(state.tracks.sub or {}) do
            if tr.id == state.sid then
                state.sub_lang = lang_of(tr) or track_label(tr, "On")
            end
        end
    end
    request_render()
end)
mp.observe_property("aid", "native", function(_, v)
    state.aid = v
    request_render()
end)
mp.observe_property("track-list", "native", function(_, v)
    local subs, auds = {}, {}
    if type(v) == "table" then
        for _, tr in ipairs(v) do
            if tr.type == "sub" then
                subs[#subs + 1] = tr
            elseif tr.type == "audio" then
                auds[#auds + 1] = tr
            end
        end
    end
    state.tracks.sub = subs
    state.tracks.audio = auds
    state.aid_count = #auds
    request_render()
end)
mp.observe_property("sub-delay", "number", function(_, v)
    state.sub_delay = v or 0
    request_render()
end)
mp.observe_property("sub-scale", "number", function(_, v)
    state.sub_scale = v or 1
    request_render()
end)
mp.observe_property("audio-delay", "number", function(_, v)
    state.audio_delay = v or 0
    request_render()
end)
mp.observe_property("hwdec", "string", function(_, v)
    state.hwdec = v or "auto"
    request_render()
end)
mp.observe_property("loop-file", "string", function(_, v)
    state.loop_file = v or "no"
    request_render()
end)
mp.observe_property("loop-playlist", "string", function(_, v)
    state.loop_playlist = v or "no"
    request_render()
end)
-- The stats readout: mpv's own properties, formatted once, drawn as text.
local function stat_set(key, value)
    state.stat[key] = value
    request_render()
end
mp.observe_property("video-codec", "string", function(_, v) stat_set("vcodec", v) end)
mp.observe_property("audio-codec", "string", function(_, v) stat_set("acodec", v) end)
-- The output size: mpv draws into a surface of its own, so osd-width and
-- osd-height are the pixels that actually reach the screen. When that surface
-- is bigger than the source, the row carries the multiplier rather than
-- leaving the arithmetic to the viewer.
PANEL.stat_output = function()
    local ow, oh = state.stat.ow, state.stat.oh
    if not ow or not oh or ow <= 0 or oh <= 0 then return end
    local w, h = state.stat.w, state.stat.h
    local text = string.format("%d \195\151 %d", ow, oh)
    local ratio = 0
    if w and h and w > 0 and h > 0 then
        ratio = math.min(ow / w, oh / h)
    end
    if ratio >= 1.01 then
        text = text .. string.format(" \194\183 %.1f\195\151", ratio)
    end
    state.stat.upscale = (ratio >= 1.01) and ratio or nil
    stat_set("output", text)
end
mp.observe_property("osd-width", "number", function(_, v)
    state.stat.ow = v
    PANEL.stat_output()
end)
mp.observe_property("osd-height", "number", function(_, v)
    state.stat.oh = v
    PANEL.stat_output()
end)
mp.observe_property("width", "number", function(_, v)
    state.stat.w = v
    if state.stat.w and state.stat.h then
        stat_set("resolution", string.format("%d \195\151 %d", state.stat.w, state.stat.h))
    end
end)
mp.observe_property("height", "number", function(_, v)
    state.stat.h = v
    if state.stat.w and state.stat.h then
        stat_set("resolution", string.format("%d \195\151 %d", state.stat.w, state.stat.h))
    end
end)
mp.observe_property("estimated-vf-fps", "number", function(_, v)
    if v and v > 0 then stat_set("fps", string.format("%.3f", v)) end
end)
mp.observe_property("video-bitrate", "number", function(_, v)
    if v and v > 0 then stat_set("vbitrate", string.format("%.1f Mbps", v / 1000000)) end
end)
mp.observe_property("audio-params/channel-count", "number", function(_, v)
    stat_set("channels", v and tostring(v) or nil)
end)
mp.observe_property("audio-params/samplerate", "number", function(_, v)
    if v and v > 0 then stat_set("samplerate", string.format("%.1f kHz", v / 1000)) end
end)
mp.observe_property("frame-drop-count", "number", function(_, v)
    stat_set("drops", v and tostring(v) or "0")
end)
-- mpv answers "no" when nothing is decoding in hardware, which is not an
-- answer to a viewer: this row says software or hardware, and unknown when mpv
-- has not decided yet.
mp.observe_property("hwdec-current", "string", function(_, v)
    local name = v and tostring(v):lower() or ""
    if name == "" then
        stat_set("decoder", "unknown")
    elseif name == "no" then
        stat_set("decoder", "software")
    else
        stat_set("decoder", "hardware")
    end
end)
mp.observe_property("demuxer-cache-duration", "number", function(_, v)
    stat_set("cache", v and string.format("%.1f s", v) or nil)
end)
mp.observe_property("file-format", "string", function(_, v) stat_set("container", v) end)
mp.observe_property("audio-delay", "number", function(_, v)
    stat_set("adelay", ltr(string.format("%+.0f ms", (v or 0) * 1000)))
end)
-- A running sleep timer counts down in the panel.
mp.add_periodic_timer(1, function()
    if state.sleep_at and state.visible and state.panel == "sleep" then
        render()
    end
end)

mp.observe_property("audio-normalize-downmix", "bool", function(_, v)
    state.boost = v and true or false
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

-- The app owns the source list, so it tells the bar what qualities exist:
--   script-message-to mivo_bar qualities {"current":"1080p","items":[...]}
-- and gets the pick back as `script-message mivo-quality <id>`.
mp.register_script_message("qualities", function(json)
    local v = decode(json)
    if type(v) ~= "table" then
        mp.log("error", "mivo bar: could not read the quality list")
        return
    end
    state.qualities = v.items or {}
    state.quality_cur = v.current
    request_render()
end)

-- Load from file: the bar draws the row, the app opens the picker, and the
-- bytes come back here as a path to add. The ask goes out as a client
-- message the app already forwards to its webview; the answer comes in as
-- `script-message-to mivo_bar sub-file <path>`.
PANEL.request_sub_file = function()
    mp.commandv("script-message", "mivo-subfile")
end

mp.register_script_message("sub-file", function(path)
    if type(path) ~= "string" or path == "" then
        mp.log("error", "mivo bar: the app sent no subtitle path")
        return
    end
    -- `select` because a viewer who just picked a file expects to see it, not
    -- to hunt for it in the list it is already looking at.
    mp.commandv("sub-add", path, "select")
    -- The sheet stays open: the new track appearing in this list is what
    -- proves the row worked, and it is already the list in front of them.
    state.panel = "subs"
    state.panel_kind = "subs"
    request_render()
end)

-- The app can open a panel directly: `script-message-to mivo_bar panel subs`
-- (or audio, quality), which is what a menu item in the app would do.
local PANEL_NAMES = {
    subs = true, audio = true, quality = true, more = true,
    speed = true, chapters = true, chapters_all = true, loop = true, sleep = true,
    stats = true, upnext = true,
}
mp.register_script_message("panel", function(name)
    if PANEL_NAMES[name] then
        open_panel(name)
        show()
        render()
    elseif name == "all" then
        state.panel = "all"
        state.panel_kind = state.panel_kind or "subs"
        show()
        render()
    elseif name == "close" then
        close_panel()
        render()
    end
end)

-- The app owns why playback stopped and what the buttons do:
--   script-message-to mivo_bar error {"open":true,"title":"..","body":".."}
-- and the bar draws the card and reports the two presses back.
mp.register_script_message("error", function(json)
    local v = decode(json)
    if type(v) ~= "table" then
        return
    end
    if v.open == false then
        state.error = nil
        state.error_hits = nil
    else
        state.error = v
        show()
    end
    render()
end)

-- The app owns the next episode: it sends the copy, and the bar draws the
-- card and owns the countdown and the progress line.
mp.register_script_message("upnext", function(json)
    local v = decode(json)
    if type(v) ~= "table" then
        return
    end
    state.upnext = v
    if v.open then
        state.panel = "upnext"
    elseif state.panel == "upnext" then
        state.panel = nil
    end
    request_render()
end)

-- The app owns what the episodes are called and what they look like. It
-- sends both neighbours so a hover can answer before the click:
--   script-message-to mivo_bar episodes {"prev":{"title":"..","meta":".."},"next":{..}}
mp.register_script_message("episodes", function(json)
    local v = decode(json)
    if type(v) ~= "table" then
        return
    end
    state.episodes = { prev = v.prev, next = v.next }
    request_render()
end)

-- The app's UI language decides the panel's side (panels spec, section 8).
-- The app owns the subtitle script's resolution (mpv_window.rs sends this when
-- a track is selected and on every change). A track with no number sends
-- nothing, and an open panel must lose its inset then, so this both stores and
-- re-syncs.
mp.register_script_message("caption-space", function(arg)
    local v = decode(arg)
    if type(v) == "table" and tonumber(v.script_w) and tonumber(v.video_w) then
        state.caption_space = { script_w = tonumber(v.script_w), video_w = tonumber(v.video_w) }
    else
        state.caption_space = nil
    end
    CAPTION.sync()
    if state.panel then
        render()
    end
end)

mp.register_script_message("lang", function(code)
    state.rtl = (tostring(code):lower():sub(1, 2) == "ar")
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
    -- The card's own buttons come first: they sit over everything else.
    if state.error and state.error_hits then
        for _, h in ipairs(state.error_hits) do
            if inside(h) then
                return h.key, M
            end
        end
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
    if M.prev_box and (state.playlist_pos or 0) > 0 and inside(M.prev_box) then return "prev", M end
    if M.next_box and state.playlist_count > state.playlist_pos + 1 and inside(M.next_box) then return "next", M end
    if inside(M.fs_box) then return "fs", M end
    if inside(M.more_box) then return "more", M end
    if py >= Y(M, M.band) then return "bar", M end
    return nil, M
end

local function seek_to_mouse(px, M)
    local t = M.track
    if t.w <= 0 then
        return
    end
    local p = (px - t.x) / t.w
    -- The rail runs the other way in Arabic, so the pointer does too: a click
    -- near the right edge is the start of the file, not the end.
    if state.rtl then
        p = 1 - p
    end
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
    -- The shortcut sheet documents N and Shift N for next and previous
    -- episode; both go through the same function as the buttons.
    { "n", function() go_episode("next") end },
    { "N", function() go_episode("prev") end },
    { "mouse_move", function()
        local px, py = mouse_pos()
        local id = hit_test(px, py)
        local was, was_panel = state.hover, state.hover_panel
        state.hover = id
        state.hover_ep = (id == "prev" or id == "next") and id or nil
        local ph = state.panel and panel_hit_at(px, py) or nil
        state.hover_panel = ph and ph.key or nil
        state.in_bar = id ~= nil or inside_panel(px, py)
        if state.held == "track" then
            local _, M = hit_test(px, py)
            seek_to_mouse(px, M)
        elseif state.held == "volrail" then
            local _, M = hit_test(px, py)
            set_volume_from_mouse(px, M)
        elseif state.held_slider then
            local h = state.held_slider
            local p = (px - h.x) / h.w
            if p < 0 then p = 0 end
            if p > 1 then p = 1 end
            if h.act then h.act(p) end
        end
        if not state.visible then
            show()
        else
            state.hide_at = mp.get_time() + HIDE_AFTER
        end
        if was ~= id or was_panel ~= state.hover_panel then
            render()
        end
    end },
    { "mouse_leave", function()
        state.hover = nil
        state.hover_ep = nil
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
        -- A panel takes the click before the bar does: its rows are controls,
        -- its background swallows the click, and a click outside closes it
        -- without also toggling play.
        if state.panel then
            local ph = panel_hit_at(px, py)
            if ph then
                if ph.act then ph.act() end
                state.held_slider = ph.slider and ph or nil
                show()
                render()
                return
            end
            if inside_panel(px, py) then
                return
            end
            close_panel()
            show()
            render()
            return
        end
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
            open_panel("subs")
            show()
        elseif id == "audio" then
            open_panel("audio")
            show()
        elseif id == "speed" then
            cycle_speed()
        elseif id == "next" then
            go_episode("next")
        elseif id == "prev" then
            go_episode("prev")
        elseif id == "error_retry" then
            mp.commandv("script-message", "mivo-retry")
        elseif id == "error_ghost" then
            mp.commandv("script-message", "mivo-back")
        elseif id == "fs" then
            mp.commandv("cycle", "fullscreen")
        elseif id == "more" then
            open_panel("more")
            show()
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
    { "ESC", function()
        if close_panel() then
            show()
            render()
        end
    end },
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
        if close_panel() then
            render()
        end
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
    -- The proof takes its last shot after the panels, which can be past the
    -- end of a short fixture. keep-open holds the final frame so the shot has
    -- a picture in it instead of an empty video output.
    mp.set_property("keep-open", "yes")
    -- Park the playhead mid-file so the shot shows the bar in a real state:
    -- progress fill, buffered portion and the chapter ticks all visible.
    local dur = mp.get_property_number("duration") or 0
    if dur > 20 then
        mp.commandv("seek", string.format("%.3f", dur * 0.5), "absolute")
    end
    -- The shots take longer than the fixture's tail. A file that ends before
    -- the last shot takes the report with it, and the run fails with nothing
    -- to read, so the proof holds the picture instead of racing it.
    mp.set_property("pause", "yes")
    local panels = {}
    if proof_panels then
        for name in proof_panels:gmatch("[^,]+") do
            panels[#panels + 1] = name
        end
    end
    if proof_upnext then
        local v = decode(proof_upnext)
        if type(v) == "table" then
            state.upnext = v
        end
    end
    if proof_episodes then
        local v = decode(proof_episodes)
        if type(v) == "table" then
            state.episodes = { prev = v.prev, next = v.next }
        end
    end
    if proof_still then
        -- A picture in the card, at the size the harness wrote it.
        local size = { thumb = proof_still, thumb_w = 320, thumb_h = 180 }
        for _, k in ipairs({ "prev", "next" }) do
            state.episodes[k] = state.episodes[k] or {}
            state.episodes[k].thumb = size.thumb
            state.episodes[k].thumb_w = size.thumb_w
            state.episodes[k].thumb_h = size.thumb_h
        end
        if state.upnext then
            state.upnext.thumb = size.thumb
            state.upnext.thumb_w = size.thumb_w
            state.upnext.thumb_h = size.thumb_h
        end
    end
    if proof_qualities then
        local v = decode(proof_qualities)
        if type(v) == "table" then
            state.qualities = v.items or {}
            state.quality_cur = v.current
        end
    end
    local was_rtl = state.rtl
    local function shoot_panels(i)
        if i > #panels then
            state.rtl = was_rtl
            -- On the table, not a local: the chunk is at the local ceiling.
            PANEL.proof_subfile(function()
                close_panel()
                local ok, size = take_proof_shot()
                mp.log("info", string.format("mivo bar proof shot=%s ok=%s bytes=%s",
                    tostring(proof_shot), tostring(ok), tostring(size)))
            end)
            return
        end
        -- A name ending in -ar shoots that panel right to left, so the mirrored
        -- layout is judged in a frame and not from the code.
        local name = panels[i]
        state.rtl = was_rtl
        if name:sub(-3) == "-ar" then
            name = name:sub(1, -4)
            state.rtl = true
        end
        state.panel = name
        state.panel_kind = (name == "all") and "subs" or name
        show()
        render()
        mp.add_timeout(0.6, function()
            local path = proof_shot:gsub("%.png$", "") .. "-" .. panels[i] .. ".png"
            local size = shot_to(path)
            mp.log("info", string.format("mivo bar proof panel=%s bytes=%s",
                tostring(path), tostring(size)))
            shoot_panels(i + 1)
        end)
    end
    -- Load from file, the app's half of it: the proof sends the same message
    -- the app sends when a file comes back from the picker, then shoots the
    -- list. The track count before and after is what fails if the handler or
    -- the add breaks; the frame is what shows the row and the new track.
    PANEL.proof_subfile = function(next_fn)
        local url = os.getenv("MIVO_BAR_PROOF_SUBFILE")
        if not url or url == "" then
            next_fn()
            return
        end
        state.panel = "subs"
        state.panel_kind = "subs"
        show()
        render()
        mp.add_timeout(0.4, function()
            local before = #((state.tracks or {}).sub or {})
            mp.commandv("script-message-to", "mivo_bar", "sub-file", url)
            mp.add_timeout(1.4, function()
                local after = #((state.tracks or {}).sub or {})
                state.panel = "subs"
                state.panel_kind = "subs"
                render()
                mp.add_timeout(0.4, function()
                    local path = proof_shot:gsub("%.png$", "") .. "-subfile.png"
                    local size = shot_to(path)
                    mp.log("info", string.format(
                        "mivo bar proof subfile=%s bytes=%s tracks=%d->%d",
                        tostring(path), tostring(size), before, after))
                    write_report(proof_shot .. ".subfile", {
                        before = before, after = after, url = url,
                    })
                    next_fn()
                end)
            end)
        end)
    end

    -- The caption inset needs a caption that obeys style margins, and every
    -- event in the fixture's own ASS carries an explicit \pos. The sidecar
    -- beside the media has a Default style and no \pos, so the block moves when
    -- the inset is set. Four frames from one panel: with a number and with
    -- nothing, in each direction, because the pair with nothing is the control.
    local function shoot_caption(next_fn)
        if not proof_caption then
            next_fn()
            return
        end
        local media = mp.get_property("path") or ""
        mp.commandv("sub-add", media:gsub("%.mkv$", ".ass"), "select")
        state.panel = "subs"
        state.panel_kind = "subs"
        local shots = {
            { suffix = "-caption.png", rtl = false, space = { script_w = 640, video_w = 640 } },
            { suffix = "-caption-none.png", rtl = false, space = nil },
            { suffix = "-caption-ar.png", rtl = true, space = { script_w = 640, video_w = 640 } },
            { suffix = "-caption-ar-none.png", rtl = true, space = nil },
        }
        local lines = {}
        local function step(i)
            if i > #shots then
                local f = io.open(proof_shot .. ".caption", "w")
                if f then
                    f:write(table.concat(lines, "\n") .. "\n")
                    f:close()
                end
                state.caption_space = nil
                state.rtl = was_rtl
                close_panel()
                render()
                next_fn()
                return
            end
            local sh = shots[i]
            state.rtl = sh.rtl
            state.caption_space = sh.space
            show()
            render()
            mp.add_timeout(0.6, function()
                local path = proof_shot:gsub("%.png$", "") .. sh.suffix
                local size = shot_to(path)
                lines[#lines + 1] = sh.suffix .. "=" .. tostring(state.caption_inset or "")
                mp.log("info", string.format("mivo bar proof caption=%s inset=%s bytes=%s",
                    tostring(path), tostring(state.caption_inset), tostring(size)))
                step(i + 1)
            end)
        end
        -- sub-add fires a sid change, and a sid change drops the stored number
        -- on purpose. Shoot only after it has landed, or the first shot races
        -- the clear and proves nothing.
        mp.add_timeout(1.0, function() step(1) end)
    end

    -- Arabic proof frames: the card's eyebrow, the pill's label and the
    -- panel headers are the three places the bar draws Arabic, and a composite
    -- is the only place that can show whether it is shaped.
    local function shoot_error(next_fn)
        if not proof_error then
            next_fn()
            return
        end
        state.error = { time = "12:41" }
        show()
        render()
        mp.add_timeout(0.6, function()
            local path = proof_shot:gsub("%.png$", "") .. "-error.png"
            local size = shot_to(path)
            mp.log("info", string.format("mivo bar proof error=%s bytes=%s",
                tostring(path), tostring(size)))
            if proof_arabic then
                local was = state.rtl
                state.rtl = true
                state.error = { time = "12:41" }
                render()
                local ar = proof_shot:gsub("%.png$", "") .. "-error-ar.png"
                local n = shot_to(ar)
                mp.log("info", string.format("mivo bar proof error ar=%s bytes=%s",
                    tostring(ar), tostring(n)))
                state.rtl = was
            end
            state.error = nil
            render()
            next_fn()
        end)
    end

    local function shoot_arabic(next_fn)
        if not proof_arabic then
            next_fn()
            return
        end
        local was = state.rtl
        state.rtl = true
        show()
        render()
        mp.add_timeout(0.6, function()
            local path = proof_shot:gsub("%.png$", "") .. "-arabic.png"
            local size = shot_to(path)
            mp.log("info", string.format("mivo bar proof arabic=%s bytes=%s",
                tostring(path), tostring(size)))
            -- The pill is not up during this pass, so put it up: its label is
            -- the other place the bar draws Arabic.
            local was_buffering = state.buffering
            state.buffering = true
            render()
            local pill = proof_shot:gsub("%.png$", "") .. "-buffering-ar.png"
            local n = shot_to(pill)
            mp.log("info", string.format("mivo bar proof arabic pill=%s bytes=%s",
                tostring(pill), tostring(n)))
            state.buffering = was_buffering
            state.rtl = was
            render()
            next_fn()
        end)
    end

    local function shoot_hover()
        if not proof_hover then
            shoot_arabic(function() shoot_caption(function() shoot_panels(1) end) end)
            return
        end
        -- Hovering a button is what a mouse does; the proof puts the state
        -- there directly so the composite can be judged.
        state.hover = proof_hover
        state.hover_ep = proof_hover
        show()
        render()
        mp.add_timeout(0.6, function()
            local path = proof_shot:gsub("%.png$", "") .. "-hover-" .. proof_hover .. ".png"
            local size = shot_to(path)
            mp.log("info", string.format("mivo bar proof hover=%s bytes=%s",
                tostring(path), tostring(size)))
            shoot_arabic(function()
                state.hover = nil
                state.hover_ep = nil
                render()
                shoot_caption(function() shoot_panels(1) end)
            end)
        end)
    end
    mp.add_timeout(proof_delay, function()
        if proof_buffering then
            -- The pill is not a panel: it gets its own frame before the panels.
            state.buffering = true
            state.buffer_phase = 0
            show()
            render()
            mp.add_timeout(0.6, function()
                local path = proof_shot:gsub("%.png$", "") .. "-buffering.png"
                local size = shot_to(path)
                mp.log("info", string.format("mivo bar proof buffering=%s bytes=%s",
                    tostring(path), tostring(size)))
                state.buffering = false
                shoot_error(shoot_hover)
            end)
        else
            shoot_error(shoot_hover)
        end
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
