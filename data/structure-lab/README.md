# Structure lab seed corpus

This is a small, reproducible **source-annotated text benchmark**, not a recording benchmark. Six historical songs were transcribed from the linked sources on 2026-11-07. Five sources use pinned Wikisource revisions; the sixth is Duke University Libraries' transcription of an 1863 lyric sheet. The original texts are public domain in the United States. Source attribution and the original publication context are retained in each record. Wikisource's site-wide CC BY-SA notice also applies to contributor material; consult the linked source if reusing its transcription or editorial contributions.

The `raw` fields are canonical benchmark inputs with bracket headings. Source chorus/refrain labels are retained, source numbered or visually distinct verses receive explicit `Verse` headings, and typography is normalized. Exact editorial changes and chorus-shorthand expansions are recorded in each entry's `notes`. Expanded chorus occurrences are interpretations of printed repeat instructions, not observed performances. They must not be used as evidence that a particular recording repeats those passages.

| Record                                             | Split    | Useful difficulty                                                    |
| -------------------------------------------------- | -------- | -------------------------------------------------------------------- |
| Battle Hymn of the Republic, 1863                  | tune     | Repeated chorus with changing final line; five verses                |
| Auld Lang Syne, Burns edition                      | tune     | Scots; repeated chorus; similar lines across distinct verses         |
| When Johnny Comes Marching Home, 1863              | tune     | One-line interleaved chorus responses; ambiguous section granularity |
| Home, Sweet Home, School Song Knapsack             | held-out | Three-line chorus; printed repeat shorthand                          |
| Clementine, Bradford 1885                          | held-out | Chorus appears only once; four long verses; different lyric variant  |
| Shall We Gather at the River, Army and Navy Hymnal | held-out | Source calls the recurring passage a refrain; extended final refrain |

`workId` identifies the composition rather than the source edition. Keep all editions, recordings, formatting variants, and lyric variants of the same work in the same split. The split is fixed before tuning. This six-song corpus is too small and stylistically narrow to establish representative accuracy or calibrated confidence; expanding it with correctly matched modern recordings and musician annotations remains necessary.

In benchmark runs, hide headings when measuring detection. Keeping stanza breaks measures structure inference with source formatting. Removing stanza breaks measures inference from lyric repetition alone. Headings-visible runs are only parsing/label-preservation controls. If the source annotations are also the algorithm's input, high accuracy is not independent validation.

There are **no real timestamps, verified instrumental windows, audio annotations, or musician approvals** in this seed. Missing timing labels are unknown, not negative instrumental examples. Do not synthesize timestamps and describe them as real evidence. Model council feedback can prioritize review and expose errors, but remains model feedback until a human or an independent source verifies it.

## Sources

- [Battle Hymn of the Republic, 1863 lyric sheet](<https://en.wikisource.org/w/index.php?title=Battle_Hymn_of_the_Republic_(1863_lyric_sheet)&oldid=15436988>)
- [Auld Lang Syne, The Poetical Works of Robert Burns](https://en.wikisource.org/w/index.php?title=The_Poetical_Works_of_Robert_Burns/Auld_Lang_Syne&oldid=14280507)
- [When Johnny Comes Marching Home, Duke University Libraries](https://library.duke.edu/rubenstein/scriptorium/sheetmusic/lyrics/Lambert__When_Johnny_comes_marching_home.html)
- [Home, Sweet Home, School Song Knapsack](https://en.wikisource.org/w/index.php?title=School_Song_Knapsack/Home_Sweet_Home&oldid=14861418)
- [Clementine, Bradford](<https://en.wikisource.org/w/index.php?title=Clementine_(Bradford)&oldid=12050499>)
- [Shall We Gather at the River, The Army and Navy Hymnal](https://en.wikisource.org/w/index.php?title=The_Army_and_Navy_Hymnal/Hymns/Shall_We_Gather_at_the_River&oldid=13800235)
