# Join phrases and adjust boundaries

Approved in chat: read one phrase, choose Previous/Next, preview a complete join or a new boundary, then apply. Keep word timing and gaps; use current Style alignment, position and Default while preserving individual fonts, sizes, colors and animation.

Use the nearest non-overlapping generated phrase on the same video track. Show all equally near candidates in an explicit neighbor chooser; reject overlapping or cross-track phrase groups. Show the selected pair in chronological order and offer Join into one phrase plus every word boundary except the unchanged original boundary. Keep this workflow in a native disclosure under phrase correction to avoid permanent extra scrolling.

Read native graphics again before applying. Validate context, selection, clip IDs, timing, text/layout and adjacency against the loaded pair before any timeline writes. Require a complete cumulative word sequence in each phrase; missing/deleted word graphics must be corrected first rather than guessing words. Block during paused generation. Reuse the existing measured layout and phrase update/cache path. A join retains the earlier phrase identifier; a moved boundary retains both existing identifiers. Preserve old cache versions for Undo/older saves. Report partial changes if a native write fails.

No automatic punctuation edits, time-gap filling, style copying, unrelated track edits or new dependencies. Live Premiere rendering and host Undo need manual verification.
