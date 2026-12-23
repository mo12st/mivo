# Fonts for the Mivo player bar

These five files are static instances built for the mpv overlay, because libass
selects a face by family name and cannot read woff2 or a weight axis. The app
itself keeps loading its families from Google Fonts; these exist so the bar can
name a face and get the right weight.

| File | Family in ASS | Built from | Axis pinned | Weight |
|---|---|---|---|---|
| MivoDisplay-Regular.ttf | Mivo Display | Bricolage Grotesque | wght 700, opsz 28, wdth 100 | 700 |
| MivoText-Regular.ttf | Mivo Text | Manrope | wght 600 | 600 |
| MivoTextBold-Regular.ttf | Mivo Text Bold | Manrope | wght 700 | 700 |
| MivoTextBlack-Regular.ttf | Mivo Text Black | Manrope | wght 800 | 800 |
| MivoArabic-Regular.ttf | Mivo Arabic | Cairo | wght 600, slnt 0 | 600 |

Built on 23 December 2026 from the upstream variable fonts in
`google/fonts` (`ofl/manrope`, `ofl/bricolagegrotesque`, `ofl/cairo`) with
fontTools `instantiateVariableFont`, then renamed: the family, full and
PostScript names are Mivo's, the outline data is upstream. No glyph was drawn
or edited.

## Licence

All three sources are under the SIL Open Font License, Version 1.1, and none of
them declares a Reserved Font Name, so a modified instance may be distributed
under a different family name, which is what these are. The licence text for
each source is in `OFL.txt` in this directory, with the copyright line each one
carries. The licence notice is also written into the name table of every file
(name ID 13), so it travels with the font.

Redistributing these files with Mivo is covered by the OFL; they are not
relicensed by Mivo's own GPL v3, and they stay under the OFL on their own.
