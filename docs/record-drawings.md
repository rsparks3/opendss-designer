# Record drawings: a one-line from a PDF, and onto a sheet

Two features for working from, and back to, a set of drawings: reading a
one-line diagram off a page of a PDF into an editable circuit, and printing
the one-line on a titled drawing sheet.

## One-line from a PDF

**File → Import from → One-line from a PDF…**

A drawing set is often all there is: a scan of the sheets as built, with no
CAD file behind it. The wizard reads the one-line off the page you choose
into buses, breakers, transformers, fused switches, transfer switches,
generators and the feeders to panels, then lays the scan behind the result
so you can check one against the other.

Everything runs in the browser. The PDF is not uploaded, and neither the
page nor the text read from it leaves the machine.

### The steps

1. **Page.** Choose the PDF and give the page number. Only that page is
   rendered, so a large set is no slower than a single sheet.
2. **Region.** Drag a box around the one-line. Take in its numbered
   conductor notes if it has them, and leave out the title block and
   schedules. Give the service voltage (the main bus) and the utility's
   voltage on the far side of the service transformer.
3. **Read.** Conductors and symbols are found, then the lettering is read.
   A D-size sheet takes a few seconds.
4. **Check.** Every element read is a row beside the scan. Hover a row to
   see where it is on the sheet. Correct the kind, the name and the
   ratings; untick anything that is not part of the circuit. Rows the
   reading was unsure of are marked, and can be shown on their own.

5. **Fix** (only when needed). The circuit built from the checked rows is
   validated, and anything that would stop it solving is offered as a
   repair: a breaker whose lead the scan lost is wired to the bus it points
   at; a scrap read as part of the drawing is removed. The recommended
   repairs are ticked. Untick any you would rather make by hand, or skip the
   step: what is left shows in the Problems tab. A generator behind an open
   transfer switch is reported as de-energised and left alone, because that
   is how the drawing shows it.

**Create one-line** replaces the drawing with the checked reading. The scan
stays behind it and is never included in an export.

### The scan behind the drawing

Two buttons join the canvas controls while a drawing has a scan: one shows
or hides it, the other moves it. While moving, drag the scan to shift it and
drag a corner to resize it (in proportion, about the opposite corner); the
drawing stays put. **Done**, or Esc, puts it back behind the drawing. Each
drag is one undo. **View → Underlay** has the same, plus how faded it is and
**Remove**.

### Conductor keynotes

A numbered hexagon on a leader off a conductor is a keynote: the number
refers to a note giving the conductor's size ("(2) SETS (4) #350, (1) #1
GROUND IN 3" CONDUIT"). When the notes are inside the region:

- each keynote is a row in the Check step, with its number and its note,
  both editable, and the size and ampacity worked out from the note;
- the conductor it is on becomes a **line** rather than an ideal wire, with
  the ampacity (NEC Table 310.16, copper, 75 °C) and impedance (NEC Chapter
  9 Table 9, copper in steel conduit) for that size and number of sets, and
  the note kept on it;
- the notes are copied into the drawing sheet's notes.

Lengths are not on a one-line: every such line is **100 ft** as a
placeholder, and the import says so. Aluminium, other conduit, or derating
are yours to apply. A note whose size could not be read (a "#1/0" that
came out "#/0") sizes nothing and is listed, rather than taking the ground
conductor's size for the phase's. Conductors with no keynote, such as
switchboard feeders sized in a schedule, stay ideal wires.

**Trace by hand**, on the Region step, skips the reading: the page is laid
behind the drawing that is open, and you place elements over it from the
palette. Use it for a page the reading cannot make sense of.

### What the reading does and does not do

It reads the drafting, not the meaning:

| On the sheet | Becomes |
| --- | --- |
| A line others tee into | A busbar, named by the lettering above it |
| A gap bridged by an arc | A breaker |
| A gap with a winding at each end | A transformer, with the kVA and voltages lettered in the gap |
| A gap with a blade and a fuse body | A fused switch |
| A closed box with three conductors into it | A transfer switch (see below) |
| A conductor ending in an arrowhead | A load named for the panel lettered below it |
| A conductor ending at a circle | A generator, marked *Standby* |
| The highest conductor that runs up and stops | The utility source |

What a one-line does not say is filled in with a plain placeholder and
listed when the import finishes, never guessed:

- **Demand.** A feeder to a panel comes in as a load of **0 kW**. Enter
  demand from the panel schedules.
- **Conductors.** A conductor with a keynote is sized from its note (see
  above) at a placeholder length; every other connection is an ideal wire.
- **Ratings that could not be read** keep a default (100 A, 500 kVA) and are
  named in the notes.
- **Breaker names** are the bus and the breaker's place along it, left to
  right (`MSB-3`). The circuit number lettered beside a breaker is shown in
  the *Read from the sheet* column but is too small to rely on.

Expect to correct some of it. On a clean 300 dpi scan of a D-size
electrical sheet the structure (buses, devices, what feeds what) is mostly
right and the lettering mostly legible; the Fix step and the Problems tab
deal with what is left. Clicking a problem selects its element and brings it
into view. A sheet scanned at an angle, a photograph, or a drawing
with hand markup over the one-line reads poorly: trace those by hand.

### Transfer switches

A transfer switch is two interlocked switches, and is drawn as two: a
closed **normal** leg and an open **emergency** leg sharing their load side,
in a labelled box. The emergency leg is a *tie switch*, so the studies that
already understand ties (contingency, transfer capability, islanding with a
standby generator) understand a transfer switch with nothing added.

Right-click the canvas → **Add transfer switch here** places one. Right-click
either leg → **Transfer … to emergency** (or **normal**) throws both
together.

### Where the scan is kept

The project file records where the scan sits and how faded it is. The
image itself is kept in this browser, not in the project: a sheet is
megabytes, and the project travels to the server on every solve. A project
opened on another machine shows a frame where the scan was, and running the
import's **Trace by hand** on the same page puts it back.

## Drawing sheet

**File → Export → Drawing sheet (PDF)…**

The one-line as it is on the canvas — overlay, notes and zones included —
on a bordered sheet with a title block down the right-hand edge, as a
record set is issued.

- **Paper.** ANSI B and D, ARCH C, D and E1, ISO A3 and A1, landscape. The
  PDF is one page at the paper's true size; text is text and lines are
  lines, so it plots sharp and can be searched.
- **Title block.** Organisation, address and an optional logo; the facility,
  its address and job number; date, scale, drawn, checked and approved; a
  revisions table; the sheet title and number; and an issue line across the
  foot, which starts as *CURRENT BUILD — NOT FOR CONSTRUCTION*. Every entry
  is yours. A blank one prints blank, and there is no seal.
- **Notes.** One per line, printed numbered beside the drawing.
- **Schedule.** Choose a bus and its breakers and fuses are tabulated, left
  to right, with their ratings and what each serves.
- **Zone marks** (1–6, A–D) around the border, optionally.

The sheet fits the drawing; it does not lay it out. Arrange the one-line
first. The drawing is never printed larger than life (a symbol is about
half an inch), so a small circuit on a large sheet leaves room rather than
swelling to fill it.

The settings are kept with the project, so the next issue starts from the
last. The same sheet can be saved as SVG or PNG.

The older corner title block on image exports (**Project properties →
sheet**) is unchanged.
