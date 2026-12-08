# Changelog

All notable changes to this project are documented here.
This project follows [Semantic Versioning](https://semver.org/).

## Unreleased

Facility planning, milestone B (planning studies), on top of milestone A
below. `frontend/e2e/planning.spec.ts` runs its exit demo end to end.

### Added

- **One-line from a PDF.** **File → Import from → One-line from a PDF…**
  reads a one-line diagram off a page of a drawing set, scanned or not,
  into an editable circuit: buses, breakers, transformers, fused switches,
  transfer switches, generators and feeders to panels, with the names and
  ratings lettered on the sheet. Four steps: page, region, read, check;
  every element read is a row to correct against the scan before anything
  is built. The scan is then laid behind the drawing (**View → Underlay**),
  or behind the open drawing with no reading at all (**Trace by hand**).
  All of it runs in the browser: the PDF is not uploaded. See
  `docs/record-drawings.md`.
  - **Conductor keynotes.** A numbered hexagon on a conductor is matched to
    the sheet's notes, and the conductor becomes a line with the ampacity
    and impedance of the size the note gives (copper, NEC 310.16 at 75 °C
    and Chapter 9 Table 9), at a placeholder length of 100 ft.
  - **Fix step.** The circuit is validated before it is placed, and what
    would stop it solving is offered as ticked repairs (wire a breaker
    whose lead was lost to the bus it points at; remove a scrap). Optional.
  - **The scan.** Canvas buttons show or hide it and put it in a move mode:
    drag to shift, drag a corner to resize in proportion.
- **Problems go to the element.** Clicking a problem selects its element
  and brings the one-line to it.
- **Drawing sheet.** **File → Export → Drawing sheet (PDF)…** prints the
  one-line on a bordered sheet at a real paper size (ANSI B/D, ARCH C/D/E1,
  ISO A3/A1) with a title block down the right edge: organisation and logo,
  facility, job number, revisions, drawn/checked/approved, sheet title and
  number, and an issue line. Numbered notes and a schedule of the devices
  on a chosen bus go beside the drawing. Every entry is the user's and
  there is no seal. Also as SVG and PNG.
- **Transfer switches.** Right-click the canvas → **Add transfer switch
  here**: a closed normal leg and an open emergency tie sharing a load side,
  in a labelled box. Right-click either leg to throw both.
- **Map wizard.** A circuit with no coordinates can now be put on the map
  (Map view → **Open the map wizard**, or **View → Map wizard…**): find the
  site by clicking, typing latitude and longitude, or an address search
  (OpenStreetMap Nominatim, only when **Search** is pressed); lay it out from
  the one-line drawing or from the line lengths; place or pin elements by
  clicking; and compare each line's length with its map distance, taking the
  map length for the lines ticked. A circuit with no coordinates shows the
  world map, in latitude and longitude, instead of an empty grid.
- **Line bends on the map.** Double-click a line on the map to add a bend;
  drag a bend to move it, double-click it to remove it.

### Changed

- Project files are format **4** (the drawing sheet and the underlay's
  placement; both optional). Format 3 files open unchanged.
- The content security policy allows WebAssembly (`'wasm-unsafe-eval'`),
  which the PDF import's page decoder and text reader need. Scripts and
  workers are still this origin's only.
- The toolbar's overlay buttons are one **Overlay** dropdown beside the
  scenario selector, with every overlay in it.

### Added (milestone B)

- **N-1 for facilities.** The contingency sweep reports the load left dark
  by priority and ranks by critical load no tie restores; adds losses and
  the islands each outage forms; can take out transformers only, or leave
  out elements by tag (series elements now carry *Tags*); and shows its
  solve count before running. **Standby** generators (a new generator field)
  start isochronous in an island an outage leaves without a source, with
  their loading judged against their rating. **Show** previews a row on the
  drawing without saving it, and **Save as scenario** keeps it. The report
  prints the worst rows (top N, set in the report dialog) as *Contingency
  ranking* with the criteria used.

- **Capacity headroom** (Studies → Headroom): every rated element's
  rating, loading and spare kVA/kW at each load level (growth years are
  levels), with whether a thermal or a voltage limit binds first, and the
  spare at the peak of the last time-series run. Utility sources gained a
  *Service capacity*. **Find maximum load here** on a busbar or load
  right-click searches the largest new load the bus can take and names the
  element or bus that bound. Both print in the report. `POST
  /api/jobs/headroom`; the hosting-capacity result now says where each bus's
  binding criterion bound (`where`).

- **Equipment duty screening** (Studies → Equipment duty, the **Duty**
  overlay, and a report section): every breaker, fuse, recloser and relay
  against its interrupting (and optional withstand) rating, and every
  busbar against its new *Bracing*, using the larger of the three-phase and
  line-to-ground fault at its terminals, times an asymmetry factor and a duty
  margin set in Project properties → Limits. Pass, fail or unrated, labelled
  a screening check, not an ANSI C37 / IEC 60909 study. `POST /api/duty`.

- **TCC chains and saved sets.** *Plot TCC* on a fuse, recloser or relay
  plots it with every protective device above it, grades each pair at the
  fault current (a bracket and a table with the margin and the rule), and
  draws the line-to-ground fault current beside the three-phase one. Device
  sets can be saved with the project (`tccSets`); the report prints one plot
  per set. Curve, pickup, time-dial and fuse-size edits redraw without a
  solve.
- **Relay time dial** (phase and ground), written to the engine and applied
  to the plot, and the **generic IEC 60255 and IEEE short-time inverse curve
  families**, offered in every relay's curve list and defined in the engine
  only when used.
- The installation sample's feeder breaker 52-F1 is now relay-tripped (IEC
  very inverse) and graded over the clinic fuse.

- **Backup sizing** (right-click → *Size backup for downstream…*): the
  generator and battery the island below an element needs over a day or a
  year, whether the energy balance closes, the hours of PV surplus the
  generator would have to absorb, and a daily verification run on the
  sized units. *Insert in a new scenario* adds them (the generator on
  standby). Printed in the report with its profile chart. `POST /api/sizing`.

### Changed (milestone B)

- The protection study's interrupting-duty warning uses the larger of the
  three-phase and line-to-ground fault current, and the project's asymmetry
  factor and duty margin.

- **Transformers are rated on nameplate kVA.** The compiler now writes
  `normhkva` (the element's own, or its kVA). It used to leave OpenDSS's
  default, 110 % of nameplate, so every transformer loading percentage,
  overload flag and hosting-capacity thermal limit was read against a
  rating 10 % above the unit's. Loading figures for transformers rise by
  that factor; exported `.dss` files carry the rating.

- **Utility outage** starts the generators marked *Standby* and those
  already running, and leaves a stopped non-standby unit off. A file with no
  standby unit keeps the old rule (every generator starts).
- N-1, switching sequences and transfer capability count load with the
  level's class multipliers and stored allocation factors, as the
  islanding study does.

Facility planning, milestone A (`OPENDSS_DESIGNER_DEV_PLAN.md`): what feeds
what, what happens when the utility goes away, and the operating
configurations of an installation-scale system.

### Added

- **Load priority, tags and building.** Loads gained *Priority*
  (critical, essential, non-essential, unassigned), *Tags* (chips, with the
  project's tag vocabulary offered) and *Building*, in the properties panel
  and as fill-down columns in the Elements tab. They travel through a `.dss`
  export as a `! designer:` comment line above the load, which the importer
  reads back.
- **Priority from class on import.** A load's OpenDSS `class=` is read on import (it is where a converted CYME or Synergi model carries its customer class). Where `config/priority_by_class.csv` maps a class to a priority, the importer sets the load's priority, keeping any the file already states. An import request may also send its own `priorityByClass`. The shipped file is empty.
- **Trace to source** and **Show downstream** on the right-click menu. The
  trace lights the path to every source that reaches the element and lists
  it with the first protective device upstream; downstream dims everything
  else and lists what the element would drop, by priority, with kW and
  customers. Open switches and out-of-service elements break a path, and a
  device on a loop drops nothing. *Select everything downstream* follows the
  same rules (it used to walk through open switches). `POST /api/trace`
  answers the same question on the server.
- **Priority overlay.** Loads in their priority's colour, and every busbar
  in the colour of the highest priority its loss would drop.
- **Critical loads** report section: every critical and essential load with
  its source, feeder, transformer and first protective device upstream.
- **Scenarios, finished.**
  - While a scenario is open, a banner across the drawing says so and offers *Return to base case*.
  - What the scenario changes or adds wears a dashed halo, and hovering an element shows each changed parameter, base → scenario.
  - The Scenarios tab can rename (✎ or double-click), reorder and *Promote to base case*. Promoting rebases the other scenarios, so each still describes the same circuit.
  - After *Run all*, the batch view can compare scenarios element by element: unserved load by priority, every bus's lowest voltage, or every element's loading, one column per scenario, with the worst value of each row picked out.
  - *File → Export → OpenDSS (.dss)* offers the base case or any scenario, fully resolved.
  - The report gained a *Scenarios* section: each scenario's changes in words and, after a batch, the unserved load, lowest voltage and highest loading of each.
  - A scenario override that is not a parameter patch is refused.
- **Loss of utility.**
  - Generators gained *Island mode*: grid-following, or isochronous. An isochronous generator holds an island's voltage when the utility is lost. It is modelled as a voltage source at its terminal: stiff in the power flow (its regulator holds the voltage), behind its subtransient reactance *Xd''* (0.15 pu unless entered) in fault studies.
  - Generators also gained *Fuel on hand*, used by the report.
  - Sources gained *Kind* (utility or other).
  - **Analysis → Utility outage** (and ⚡ in the Scenarios tab) makes a scenario with every utility source out of service and every generator isochronous, opens it, and turns on the new **Islands** overlay. In that overlay, each island is drawn in its own colour and what no source reaches is grey. After a solve, a card per island shows what carries it, the load it serves, each machine's loading against its rating and fuel, and the voltage range; a card for what is dark lists the unserved load by priority. A card turns red when a machine is past its rating or critical load is unserved.
  - Every solve carries this island summary. `POST /api/islands` gives the islands from topology alone.
  - The report gained *Loss of utility*: the islands and the unserved loads of each scenario a generator carries, with the modelling note.
  - Validation now judges islands on the circuit as it will be solved (the open scenario applied, sources out of service not counted). It says so when no source is in service, and warns when two machines hold one island.
  - The Installation campus sample carries two outage scenarios.
- **Allocate to a metered value.**
  - Right-click a meter point (a source, a breaker or other device, a transformer or a line) and give the measured kW. Optionally also give kvar or PF, demand factors by priority or tag, and where the measurement came from.
  - The loads below it are scaled until the solve agrees within 0.5 % (at most five solves).
  - The factor is stored with the project and applied at every solve, so the entered values are kept. A small ×factor tag marks each scaled load. *Bake into loads* writes the values in instead, and *Clear* removes the allocation.
  - Loads gained *Fixed* (metered separately, never scaled).
  - Zones are judged on the base case, so they hold through any scenario. Two zones may not overlap.
  - The `.dss` export writes the allocated values with a comment giving the factor; the CIM export writes the allocated values too.
  - The report gained *Load basis*.
  - The existing allocation from billing or AMI data now iterates to 0.5 % instead of two fixed passes, and leaves fixed loads alone.
  - Routes: `POST /api/allocate/zone` and `/api/allocate/bake`.
- Samples: **Installation campus** (a fictional base: utility service, split
  main bus, three feeders, a normally-open tie, two standby generators,
  loads at every priority) and **Looped feeder, two sources**.
- The project file format is version 2. A version-1 file opens unchanged;
  an older build opening a version-2 file warns before saving over it.

## 0.9.0 — 2026-11-15

Distribution planning. Load levels and scenarios, Volt/VAR and contingency
studies, hosting capacity and interconnection screening, the secondary,
protection and reliability depth, CIM and MultiSpeak interchange, harmonics,
and help hints when someone seems stuck. The studies are a feature a hosted
instance may withhold per plan.

### Fixed

- Scrolling a panel over a focused number box or dropdown no longer changes
  its value: the control drops focus when the wheel reaches it and the panel
  keeps scrolling.

### Added

- **Help hints when you seem stuck.** The editor notices the same thing not
  working several times -- selection boxes drawn when a pan was wanted,
  palette items dragged onto the drawing, wires dropped on nothing, an
  element placed and at once removed, Solve pressed while errors block it --
  and puts up a card saying what works (right or middle drag pans, click then
  click places, drop on a dot, Esc ends placement, the Problems tab). One at a
  time; *Got it* retires a hint, and so does doing the thing it teaches.
  **Preferences → Help hints** turns them off or brings them all back.
- **Load levels.** A project can define load conditions — a multiplier on
  every load, multipliers by load class on top, and whether loading is
  judged against the normal or the emergency rating — in **Project
  properties → Load levels**, and pick one in the toolbar or **Analysis →
  Load level**. Snapshot, fault, time-series and every other run use it,
  and the status line and the report say which. Loads gained a *Class*
  field; lines, switches and protective devices an *Emergency rating* in
  amps and transformers and regulators one in kVA, read and written on
  import and export. See *Planning* in the docs.
- **Scenarios.** Alternatives to the base circuit, stored as element-level
  deltas: open one from the **Scenarios** tab or **Analysis → Scenario**
  and every edit on the drawing belongs to it until you return to the base
  case; switch, duplicate, describe and delete them. A saved project keeps
  the base, every scenario and which one was open.
- **Compare.** *Pin solve as baseline*, then solve again (another scenario,
  another level, an edit): the **Compare** overlay colours every bus and
  element by what changed, the **Compare** tab lists the changes largest
  first with the headline differences, and the report gained a
  *Comparison* section.
- **Batch runs.** *Run all* in the Scenarios tab solves every scenario at
  every load level as a background job (progress, cancel, result kept on
  the server under `/api/jobs`) and tabulates the worst voltage, loading,
  losses and violations of each; the report gained a *Scenarios and load
  levels* section.
- **Capacitor controls** as settings on the capacitor (`CapControl`:
  voltage, current, kvar, pf or time, watching a line, transformer, switch
  or its own terminal), and **smart inverter functions** on PV systems and
  storage (`InvControl`: volt-var, volt-watt, both, watt-pf, watt-var)
  pointing at **inverter curves** in the Curves tab, with the IEEE 1547
  Category A and B defaults one click away. Imported controls and curves
  fold onto their elements instead of riding along as passthrough text.
- **Regulator reverse-power and cogeneration modes** (`reversible`,
  `revvreg`, `revband`, `cogen`).
- **Control operations** in every time-series run: tap changes per
  regulator and switchings per capacitor bank, in the summary and as a
  per-step series.
- **Hosting capacity.** The **Hosting** tab finds how much DER — or how
  much new load — every bus can take before a criterion binds: voltage,
  thermal at the level's rating, voltage change when the unit trips,
  reverse power through a regulator and at the substation, fault-current
  increase and interrupting duty (analytic, against a base fault study),
  and the islanding ratio of the protection section; each switchable, each
  with its limit. Two methods — bisection at every bus, or a sensitivity
  probe per bus confirmed by a solve (the shape of EPRI's DRIVE) — plus an
  hourly mode over the loadshapes. Pre-existing violations are excluded
  and listed. The **Hosting** overlay colours the drawing and the map, the
  result exports as GeoJSON and CSV, and the report gained a *Hosting
  capacity* section. `docs/hosting-capacity.md` describes the method and
  what has been checked.
- **Interconnection screening.** **Analysis → Screen a DER
  interconnection…** (or *Screen a DER here…* on an element) runs one
  application at a point of common coupling through the SGIP / IEEE 1547
  screens — aggregate generation against 15 % of the section's peak and
  100 % of its minimum load, fault-current contribution, interrupting
  duty, rapid voltage change on trip, steady-state voltage, loading,
  effective grounding, and the smart-inverter settings required — with a
  pass / supplemental / fail outcome and a report section.
- **Fault-element solves.** `POST /api/faultpoint` runs a three-phase,
  line-to-ground, line-to-line or double-line-to-ground fault, through any
  resistance, at one bus and returns the current in the fault and in every
  series element; `POST /api/jobs/fault-sweep` adds the minimum fault
  currents (line-to-line, and line-to-ground through resistance) at every
  bus to the maximum ones the fault study gives.
- **The Studies tab** (the Hosting tab, grown): hosting capacity,
  **N-1 contingency** (every device taken out; the tie switch — a breaker
  marked *Tie switch*, or any normally-open one — that restores the most
  load, with the worst voltage and loading while it does), **transfer
  capability** of a tie both ways, **setting sweeps** of regulator and
  capacitor controls over a day, **CVR evaluation** (energy saved, CVR
  factor, lowest customer voltage), **capacitor placement** by loss
  reduction, **phase balance** (head and bus unbalance, every lateral
  tried on each other phase, *Apply* re-pins it), **loss evaluation** by
  element class over a day or a year with a cost, and the **feeder
  capacity** (the load multiplier at which a criterion first binds). Each
  has a report table under *Planning studies*. `docs/studies.md`.
- The toolbar stays one row high (it scrolls sideways on a narrow window);
  the Compare and Hosting overlays are reached from their tabs and the
  Analysis menu.
- **Conductors and geometries.** The Line codes tab gained *Geometries*
  (which conductor hangs where on the pole; a line on a geometry needs no
  line code) and *Conductors* (WireData, and CNData / TSData for cables),
  with a starter library of standard ACSR, AAC, copper and
  concentric-neutral sizes (`config/wiredata.csv`). Imported files keep
  their geometries and wires whole instead of a computed matrix.
- **Transformer catalogue** (`config/transformers.csv`): pick a pole, pad
  or substation unit and its nameplate is applied; and the **120/240 V
  centre-tapped service transformer** (*splitphase*), the engine's
  single-phase three-winding form, with 120 V loads pinned to leg A or B
  and 240 V loads across both.
- **Model QA** in the Studies tab: completeness per element class and the
  findings a planner wants fixed before signing a model (placeholder
  impedances, implausible lengths, loads without customers or a class,
  voltage bases no winding matches, loops, unmarked open points, elements
  with no place on the map); CSV export and a report table.
- **Service transformers** in the Studies tab: loading, hours over rating,
  hottest-spot temperature and IEEE C57.91 loss of life for every service
  transformer over a day or a year, and the lowest voltage at every
  secondary load against 114 V at the meter.
- **Load allocation** (Analysis → Allocate loads from meter data…):
  billing kWh (with class load factors), demand kW or AMI intervals
  pasted as CSV and matched to loads by name, bus or class; AMI intervals
  become loadshapes; an optional metered feeder-head kW scales the whole
  model. Applied as a scenario or to the base case.
- **Adoption scenarios** (Analysis → Adoption scenario…): EV chargers,
  heat pumps or rooftop PV drawn at random among a class of loads at a
  given adoption rate, with built-in EV charging shapes, several draws as
  scenarios for the batch to solve.
- **Growth levels** in Project properties (a rate and years ahead become
  load levels), a **Class** column in the report's loads table, report
  lengths in **miles and feet** when the project says so, and a **change
  log**: every parameter change with its time, the study's engineer, the
  element, from what to what and in which scenario, shown in Project
  properties and printed as a report section.
- GIS import: a line layer's distributed load (kW, kvar columns) is split
  the exact way, two thirds a quarter of the way along and one third at
  the end.
- **Protection depth** (Studies → Protection): a fault anywhere on a line
  (the line split at a chosen fraction, any fault kind, through a
  resistance), every device's **reach** (the minimum fault at the end of
  its zone against its pickup, with DER infeed taken off), **fuse saving
  and fuse blowing** for every recloser–fuse pair from the curves, and
  **where a recloser helps most** (one tried mid-way on each line, the
  reliability study rerun, ranked by the fall in SAIDI). Breakers can be
  **sectionalizers**, reclosers carry **reclose intervals**, fuses a
  **total-clear curve**, and the report's protection section gained a
  **settings sheet**.
- **Reliability indices**: MAIFI, ASAI, CEMI₁/₂/₃/₅, ASIFI and the customer
  interruption cost by class, in the Reliability tab and the report.
- **CIM import and export** (IEC 61968-13 / CIM100 RDF/XML): lines and
  per-length impedances, transformers in the end and tank forms with tap
  changers, switches and protective devices, loads and their phases,
  sources, capacitors, PV, batteries and machines, coordinates. **File →
  Import from → CIM…** and **File → Export → CIM**.
- **MultiSpeak network model import** (the co-op GIS exchange): line
  sections by section and parent id, transformer banks, devices,
  capacitors, meters, GPS coordinates. Written from the specification and
  checked against a synthetic sample; a real export is wanted.
- **Results to GIS**: **File → Export → Results to GIS** writes every bus
  and line with coordinates and the last results (voltage, loading,
  hosting capacity, reliability section, phases) as GeoJSON, CSV or KML.
- **Power quality** in the Studies tab: harmonic distortion at every bus
  (THD and the worst harmonic against IEEE 519) and the rapid voltage
  change of a motor start or a DER trip.
- **`opendss-designer run`** and `opendss_designer.studies.run_study`: every
  study by name, headless, on a saved project or a `.dss` file; `GET
  /api/studies` lists them. `docs/api.md`, `docs/interop.md`.
- A `studies` package (`opendss_designer.studies`) and background jobs
  (`core/jobs.py`) for the planning studies to come; the demo and hosted
  plans gain a `maxStudySolves` limit.

- **DSS view.** **DSS**, beside One-line and Map, shows the OpenDSS script
  the drawing compiles to: read-only, line-numbered, with find, Copy and
  Save .dss. It follows edits made in the properties panel and the
  Elements tab.
- **Coordinates in the Elements tab.** Once a circuit has coordinates, each
  element type's table gains X/Y (or Longitude/Latitude) columns you can
  type into; clearing one removes the element's own coordinate, and `x=`
  filters to the elements without one.

### Changed

- **Large circuits draw symbols when they fit.** A large circuit used to
  switch between the overview and symbols at one zoom; it now switches by
  how many symbols would be in view, so a narrow lateral shows its
  elements zoomed well out and a wide view stays an overview on any screen.
  A **minimap** of the whole drawing sits at the bottom right of a large
  circuit; click or drag on it to move the view.
- **The Elements tab draws only the rows in view.** A feeder's thousand
  loads opened in a second and made every drag on the canvas stutter while
  the tab was open; the table now scrolls through them in a fixed window.

### Fixed

- **Find** on a large circuit now frames the element it found; it asked
  the canvas to fit nodes it had not been given, and nothing moved.
- **The development build** (Vite) took a minute to show a large circuit's
  symbols after a zoom or an undo: StrictMode runs mount effects twice, and
  every symbol re-measured itself on the second run. The production build
  was unaffected.
### Changed

- **CYME and Synergi import on a hosted instance.** The published container
  image now has the converter plugin built in, and a reverse proxy that
  tightens limits per request can withhold the import per request (a
  `features` object in the limits header; the formats stay on the menu,
  marked locked, with the proxy's reason when clicked). On
  opendssdesigner.ryanmsparks.com the import is part of the Pro plan. Each
  conversion runs in its own short-lived process, so the plugin's memory
  comes back when it is done and a conversion that hangs is stopped
  (`OPENDSS_DESIGNER_CONVERT_TIMEOUT_S`, 300 s in demo mode).

## 0.8.0 — 2026-10-15

Real models in. A 10,000-element feeder opens, draws and solves in seconds;
the circuit sits on a map at its coordinates; shapefiles, GeoJSON, CSV and,
with the converter plugin, CYME and Synergi models come in through File →
Import from. Behind it, the studies a utility is asked for: reliability
indices from the engine's meters, ratings on every shunt element, zones and
a title block on the drawing, and study reports in any script.

### Added

- **Real feeders, full size.** A 10,000-element feeder now imports, lays out
  and draws in about two seconds, pans smoothly and solves in about one
  (EPRI's ckt24 used to not finish drawing). Zoomed out, a large circuit is
  an **overview** coloured by the overlay; zoom in and the symbols return,
  only those in view. **Clean up** lays large circuits out as a tidy tree
  with the trunk straight down.
- **The map.** **Map**, at the top right of the drawing, shows the circuit at its coordinates
  over OpenStreetMap (or your own tiles, or none): lines along their routes,
  devices where they connect, the voltage, loading and phases overlays on
  the ground. Select and edit there, drag a bus to move it. Coordinate
  systems: pick any NAD83 State Plane or UTM zone (1,601 bundled), type an
  EPSG code, or paste a proj4/WKT definition, in **Project properties**.
  The IEEE samples carry EPRI's bus coordinates, so they open on the map too.
- **GIS layers and CSV tables.** **File → Import from → GIS layers or CSV
  tables** reads shapefiles (loose or zipped), GeoJSON and CSV: say what
  each layer is, match its columns to properties (done for you where the
  names are familiar, and remembered), and the network is built from bus
  columns or, as GIS draws it, from where line ends meet and devices sit.
- **CYME and Synergi.** With the optional **opendss-designer-convert**
  plugin installed, **File → Import from** converts CYME and Synergi models.
- **In service.** Every element can be taken out of service and stays on
  the drawing, dashed. A `.dss` file's disabled elements (open ties, spare
  connectors) now import this way instead of disappearing.
- **Voltage bases** in **Project properties**, read from an imported file's
  `set voltagebases`.
- Transformer **no-load loss** and **magnetising current**, load **CVR
  factors**, and a source's **X/R** in the properties panel.
- **Shunt elements have ratings too.** A generator, PV system or storage
  unit is now loaded by its apparent power against its kVA rating (a
  generator gained a *Rating (kVA)* field; blank keeps OpenDSS's 1.2 × kW),
  and a capacitor by its current against the 135 % of rated that IEEE 18
  lets it carry continuously. The loading overlay, the hover tooltip, the
  time-series loading series and the study report's *Abnormal conditions*
  and *Generation* tables all judge them; previously only lines,
  transformers and switches were checked.
- **Study reports in any script.** A PDF whose text goes beyond Latin-1 (a
  bus named in Cyrillic, a note in Chinese, a Greek study title) is set in
  DejaVu Sans, fetched the first time it is needed and cached by the
  browser, instead of printing those characters as `?`. Reports that fit
  the standard fonts are unchanged, apart from being smaller: the PDF's
  streams are now compressed.
- **Reliability indices.** The *Reliability* overlay (and the new
  *Reliability* tab) runs OpenDSS's EnergyMeter reliability calculation
  and reports **SAIFI, SAIDI and CAIDI**, with the drawing coloured by
  protection section — a fuse, recloser or relay and everything down to
  the next one — loads badged with their customers and section heads with
  the customer interruptions a year their section costs. Lines, transformers,
  regulators and switches gained *Fault rate*, *Permanent faults*, *Repair
  time* and a *Reliability meter here* checkbox, loads a *Customers* count;
  blanks take OpenDSS's defaults, imports read what a file set, exports
  write it back. Meters go on every element leaving the source bus unless
  you flag your own. Branches above the first protective device are drawn
  grey and reported as uncounted, which is OpenDSS's convention and the
  reason a feeder wants a relay at its head. The study report has a
  *Reliability* section: indices, zones, sections and every element's
  rates. Every incumbent sells this as a module.
- **Zones on the drawing.** Press **Z** (or the palette's *Zone*, or *Edit
  → Add zone*) and drag out a labelled, tinted rectangle behind a group
  of elements, the way a one-line marks a substation, a feeder or a
  service area; six colours, resizable by its handles, picked up by its
  border or its label so that what is inside stays clickable and
  box-selectable. Drawing only, like a note: never compiled, never
  counted, never makes results stale, and Clean up redraws it around what
  it held. Exported images and reports carry it; a `.dss` export records
  it as a `! Zone:` comment naming the elements inside.
- **A sheet border and title block on exported images.** Tick the box in
  *File → Project properties* and every SVG and PNG export (the one-line
  in a study report too) comes out on a drawing sheet: a double border
  and a title block in the bottom-right corner carrying the study title,
  case, engineer, company, circuit, overlay, date and software version.

### Fixed

- A submenu (**Arrange → Align**, **File → Export**) clicked on, rather than
  only hovered over, stays open instead of closing again.
- **Elements tab** picks its element type from a dropdown; the row of
  fifteen type buttons ran off the right of the window.
- **Components panel**, dragged narrow, snaps each button to a fixed square
  around its symbol instead of shrinking the buttons with the text gone.
- Importing real utility models (all measured on EPRI's and the IEEE's
  large test feeders, now in CI): a master file that redirects to the file
  defining the circuit imports whole; a folder with unrelated scripts or two
  masters imports, with a note; 120/240 V services no longer read 1.73 pu;
  a two-phase line on a one-phase line code no longer floats a phase; a
  substation LTC stays a transformer; series reactors, taps, winding
  resistances, magnetising current, CVR and ZIP loads and source X/R are
  kept; names keep their dashes, so controls still find them; feeders that
  need more than 15 iterations converge; coordinates given before the bus
  list existed are kept.
- No more false phase warnings on single-phase transformers written with a
  node on both windings, or on centre-tapped services.
- Selecting or moving something no longer re-validates the whole circuit.

## 0.7.0 — 2026-10-11

Real feeders in, proof that the numbers are right, the platform polish of
M7, and the first study you can hand to a colleague: a PDF and Excel report
built in the browser, with the abnormal-condition limits it judges against
set per project, and notes on the drawing to say what the reader is looking
at.

### Added

- **A menu bar**: File, Edit, View, Arrange, Analysis and Help, laid out the
  way desktop drawing tools lay them out — click a title to open it, hover
  across to the next, arrow keys and Enter to walk it, shortcuts printed
  beside every item. The toolbar under it keeps what gets pressed all day:
  name, undo/redo, Solve, Auto, the analysis mode and the overlays. New
  commands along the way: **Cut** (Ctrl+X), **Select all** / **Select none**
  (Ctrl+A / Ctrl+Shift+A), **Zoom in/out/Fit** (Ctrl+= / Ctrl+- /
  Ctrl+Shift+H), **Solve** on F5, **Clean up** on Ctrl+Shift+L, **View →
  Grid / Snap to grid** and panel toggles (remembered per browser),
  **Help → Keyboard shortcuts** (or `?`) and **About**.
- **Arrange → Align and Distribute** for a multi-selection (edges, centres,
  tops, middles, bottoms; even gaps across or down), **Flip horizontally /
  vertically** (Shift+H / Shift+V, also on the right-click menu) with text
  inside symbols kept readable and terminals following the mirror, and
  **Edit → Find** (Ctrl+F) to jump to an element by name. Image exports
  draw flipped symbols flipped.
- **Split line.** Right-click a line → *Split line here* puts a new bus
  (named after the line, `LN1_MID`) where you clicked and turns the line
  into two, its length divided in proportion to where the click fell along
  the drawn line; every other setting carries to both halves, the second
  named `LN1_2`. **Arrange → Split line** does it halfway along. One undo
  step.
- **Nothing in an imported file is lost any more.** Elements the editor
  does not draw (monitors, energy meters, capacitor and inverter controls,
  XY curves, reactors, a four-winding transformer) are kept verbatim in a
  new **Passthrough** tab, run in solves when safe, and are exported again;
  the file's comments are written back above the elements they described.
  Renaming an element rewrites the references to it. Previously these were
  listed as skipped.
- **A second layout engine, and a left-to-right layout.** Arrange →
  *Layered layout with routed wires* uses ELK (elkjs, loaded on first use)
  to place the circuit under Clean up's rules and route every line in right
  angles around the symbols. Arrange → *Layout direction → Left to right*
  lays long feeders across the page, series devices on their side, for
  either engine.
- **Compact pass-through buses.** A bus that only joins two lines is drawn
  as a short, unlabelled bar after Clean up or an import — most of an
  imported feeder's buses — with a *Compact* checkbox to undo it.
- **Dark mode.** View → Theme → Light, Dark or *Same as the system*; the
  panels, the canvas, the symbols and the plots all follow it. Image exports
  stay on white paper in dark ink whatever the screen shows.
- **Your own phase colours.** View → Preferences… picks the colours the
  Phases overlay uses for A, B, C and two-phase lines — the convention
  varies by utility — and they carry into exported images.
- **Save to file** (Ctrl+Alt+S) and **Open file…** (Ctrl+Shift+O): in
  Chrome and Edge a project file opened or saved from disk stays linked, and
  the next save writes back over the same file instead of downloading a new
  copy. Other browsers download, as before. The browser library is still
  what **Save** (Ctrl+S) uses.
- *Unsaved changes* beside the circuit name while there is anything to save;
  click it to save.
- **Line codes.** A conductor library that travels with the circuit, the way
  load shapes and time-current curves do: each code is a phase count, units
  and the full R, X and (optional) C matrices — or sequence values — and a
  line picks one under **Conductor** in its properties. The **Line codes**
  tab shows and edits them in OpenDSS's own spelling (lower triangle, rows
  separated by `|`) so a table can be pasted straight in. Codes export as
  `LineCode` objects and come back on import.
- **Validation against the IEEE test feeders** (`docs/validation.md`,
  regenerated by `scripts/ieee_validation.py`, held in CI by
  `tests/test_ieee_feeders.py`): EPRI's 13, 34, 37 and 123-bus files, solved
  as the app solves them, against Kersting's published voltage profiles.
  With the published taps every bus agrees within 0.0014 pu; the 37-bus to
  0.0001 pu once its regulators are made ideal the way EPRI's own 13-bus
  file does. The same page measures the import round trip.
- A regulator's winding **connection** (wye or delta) is a property, so an
  open-delta regulator imports and exports as one.
- **✦ Clean up.** Redraws the circuit as a top-down tree: every shunt device
  in one evenly spaced row directly beneath its busbar, each bar widened to
  fit what leaves it, regulator banks fanned out instead of stacked, lines
  bent below the load row so they never cross a load, nothing overlapping.
  Runs on every `.dss` import, one undo step on a hand-drawn circuit.
- **Editing many elements at once.** A multi-selection turns the properties
  panel into *Edit N elements*: the settings every selected type shares, a
  value applying to all, *(mixed)* where they differ, and relative edits on
  numbers (`×1.1`, `/2`, `+5`, `-5`). Picks: right-click → *Select everything
  downstream*, *Select all loads*, *Select all loads on phase B*, *Keep only
  the loads selected*; a filter in the Elements tab (`kw>100 loadshape:day`)
  with *Select matching*; and the table highlights whatever is selected on
  the canvas.
- **The IEEE 13, 34, 37 and 123-bus test feeders as samples** (with EPRI's
  comments kept and pass-through buses compact), in the
  Samples… menu, exactly as the Import button reads EPRI's files
  (`scripts/make_ieee_samples.py` regenerates them, laying them out with the
  app's own layout).
- **Abnormal-condition limits are a project setting.** File → *Project
  properties…* sets the undervoltage and overvoltage limits (pu) and the
  loading warning and overload levels (%), saved with the project. The
  voltage and loading overlays, their legends, the profile plots' limit
  lines and the solve's undervoltage/overvoltage/overload flags all follow
  them; the defaults are still 0.95–1.05 pu and 100 % of rating. The same
  dialog holds a study title block (title, case, engineer, company,
  description) for study reports.
- **Notes on the drawing.** Press **N** (or the palette's *Note*, or
  *Edit → Add note*) and click to place a text note, then type; Ctrl+Enter
  or clicking away finishes, and double-click edits it again. Right-click
  empty canvas for *Add note here*, or an element or line for *Add note
  pointing here*, which draws an arrow to it that follows it around. Drag
  either side to set a note's width; the properties panel sets its text
  size, box and what it points at. Notes go into image exports, keep their
  place beside what they point at through Clean up, are found by Find, and
  are written into exported .dss files as `! Note:` comments (above the
  element they point at). They are drawing only: editing one never makes
  the results stale, and they do not count against the hosted plans' size
  limits.
- **Study reports.** *File → Export → Study report…* (Ctrl+Shift+E) writes
  a PDF, an Excel workbook, or both, laid out like the study reports of the
  distribution planning tools. The title page carries the study block and
  planning criteria. The load-flow sections give the summary, the abnormal
  conditions (worst first), per-phase bus voltages with a voltage profile,
  branch flows, loads and generation, and losses by type and by element.
  Then come the one-line (vector, on a page turned to suit it, 11×17 for a
  large feeder) with its notes, and, when chosen, short-circuit currents,
  protective device settings with operating times, interrupting duty,
  coordination findings and a TCC plot, and a time-series summary. Rows
  outside the criteria are tinted. The workbook has a sheet per section,
  numbers stored as numbers with units in the headers, and every step of a
  time-series run. Studies the report needs are run first. Everything is
  built in the browser; the PDF and Excel libraries load on first use.

### Fixed

- The voltage profile (Graph tab, and now the report) followed the feeder
  only through transformers and breakers, so every bus behind a regulator,
  fuse, recloser or relay was left off it. On the IEEE 13-bus feeder that
  was all but two buses.
- The view could not zoom out past 20 %, too close to show a large feeder
  whole; it now goes to 5 %.
- Opening a sample, a saved circuit or an import fitted the view before the
  new drawing had been measured, so it often zoomed in on one corner. It now
  waits for the drawing to be laid out, then fits all of it.

- **Importing a real feeder lost every line's impedance.** A `LineCode`
  defined by phase impedance matrices — which is how every real feeder is
  written — came back as the engine's default `r1 x1 r0 x0`, so the 13-bus
  solved 0.07 pu wrong with a third of its losses. Line codes now import
  whole; a line built from a `LineGeometry` gets a code named after the
  geometry, and one that wrote its own matrix gets a code of its own name.
  The four IEEE feeders now round-trip within 0.00002 pu.
- Import also dropped a transformer's `%loadloss` (the export wrote the 0.5 %
  default), the source's `MVAsc3`/`MVAsc1` (2000/2100 MVA defaults), a load's
  `vminpu` (0.85 in place of the file's 0.95), a switch's own impedance and
  capacitance (`c1=0 c0=0` on a jumper is not the engine's default) and a
  regulator's delta connection. All of them come through now.
- A file reference wrapped in parentheses — EPRI's own IEEE 123-bus run file
  writes `Compile (IEEE123Master.dss)` — was read as a missing companion file
  and refused the import.
- **New** now clears the circuit's curves and line codes along with the
  drawing.
- Resizing a busbar made the canvas report new sizes a frame later, and each
  report was an undo entry that undid nothing. Measurements are no longer
  part of the undo history.
- The bus kV sanity check flagged every single-phase wye load, capacitor and
  regulator against its own bus (a 2.4 kV load on a 4.16 kV bus is what
  OpenDSS expects: a single-phase wye element's kV is line-to-neutral). It
  now brings every declaration to line-to-line before comparing.

## 0.6.0 — 2026-09-18

Phases, and the drawing as something you can hand to someone. A feeder is
mostly single-phase laterals; until now every one of them sat on phase A, and
nothing you drew could leave the screen. This release also carries 0.5.3 to
0.5.5, which were never published to PyPI.

### Added

- **Which phase a lateral is on.** Every element with a phase count has a
  **Phase(s)** picker: `B`, `A-C`, or left at the default, which takes the
  first N phases exactly as OpenDSS assumes — so every circuit drawn before
  this compiles to the same text it did before. A pin carries through lines,
  switches and regulators and stops at a transformer, whose secondary starts
  at A again. Validation walks the phases out from the source and warns when
  an element asks for a phase its bus never receives; a 3-phase element pinned
  to one phase is an error. Lines short of three phases are labelled on the
  one-line.
- **Results say which phase they are on.** Tooltip rows read A, B, C (and N
  for a neutral) instead of "ph 1", element currents are named after the
  phase they flow on, and the voltage badge names the weakest phase on any
  bus short of three phases, or on a three-phase bus whose phases disagree by
  more than 0.002 pu. A balanced trunk keeps its plain badge.
- **A Phases overlay** next to Voltages, Loading, Power and Fault: lines and
  symbols wear the colour of the phases they are on, wires and busbars the
  colour of the phases that actually reach them, with a legend on the canvas.
  It needs no solve. A bus nothing reaches is grey and badged *unfed*, so a
  lateral behind an open fuse looks dead rather than defaulting to A, and a
  load pinned to C on a B lateral is a green symbol on a blue wire.
- **Three-winding transformers.** A third entry under windings grows a third
  terminal leaving the symbol to the right, X(H-T) and X(L-T) appear for a
  three-winding unit only, removing the tertiary removes its wires, and a
  three-winding unit in a `.dss` file imports instead of reporting as
  unsupported.
- **Image: SVG / PNG.** The drawing as it is on screen, with the active
  overlay, a colour key and a caption (name, overlay, date). The SVG is a
  genuine vector file — real paths and text, no embedded screenshot — so it
  opens and edits in Inkscape, Visio and PowerPoint; the PNG is rendered from
  it at 2× for reports and slides. Selection is cleared first and the view's
  zoom and pan do not affect the result.

- **Ground-fault coordination.** Every check now runs twice: phase units
  against the 3φ fault current, ground units against the 1φ one, so a pair that
  grades on phase and not on ground is caught. Reclosers gained ground fast and
  delayed curves (a ground pickup alone never created a ground unit, on a
  recloser or a relay).
- **A circuit can carry its own time-current curves.** The new **Curves** tab
  takes a manufacturer's table as pairs of "multiple of pickup, seconds",
  previews it on log-log paper, and offers it on every protective device
  alongside the ten the engine ships. Curves save with the circuit, export to
  `.dss` as `TCC_Curve` objects and come back on import; a device pointing at a
  curve that no longer exists falls back to its default and says so.
- **The 75% rule for fuse pairs.** Two fuses in series are graded by ratio —
  the one below must melt inside 75% of the melting time of the one above —
  rather than by the 0.25 s margin that suits relays and reclosers.

### Changed

- **Import .dss sits next to Open** in the toolbar, with the other ways of
  opening a circuit, rather than after the exports.
- **Line labels only dim under the loading and power overlays** when results
  are stale. They used to fade after any edit, which left a phasing map with
  faint names.
- **Breakers and protective devices follow the phase pin on both terminals.**
  They hard-coded phase A, so a fuse in a pinned lateral silently islanded
  everything past it; the importer also dropped their node suffixes.

### Fixed

- **An open protective device no longer aborts the engine.** A blown fuse or an
  open recloser was held open with `action=open` on its control, which works
  but crashes the Linux build of OpenDSS partway through a solve. It is now a
  disabled control over an open switch — the same result, and the only other
  ordering that holds (opening alone is undone when the solve resets the
  control; disabling after opening re-closes it).
- **An open device survives export and import.** Being disabled, its control
  was skipped by the typed iterators, so it came back as a plain breaker with
  its type and settings lost. Devices are now read by name.
- **Fault studies no longer carry the control objects into the study.** A fault
  study is a Thévenin impedance per bus, where nothing operates — storage was
  already dropped for crashing it, and regulators, fuses, reclosers and relays
  now are too, after a Linux build aborted partway through a study of a feeder
  carrying them. The answers are unchanged.
- **A pair past the end of its curves is no longer graded.** Beyond the last
  published point every curve runs flat, so two very different devices appeared
  to operate at the same instant and any pair out there looked like a defect.
- **A recloser's ground pickup survives export and import** even when it has no
  ground curves; it was being dropped and coming back as the engine's default.

## 0.5.5 — 2026-09-13

Protection: the devices, their curves, and what the curves say about each
other. Nothing here changes an existing circuit — every addition is a new
element type or a new tab.

### Added

- **Step-voltage regulators** (++v++ in the palette). A regulator is an
  equal-ratio transformer plus the `RegControl` that taps it, and the editor
  treats it as one element: voltage setpoint and bandwidth on the 120 V control
  base, PT ratio (derived from the rated kV when you leave it blank), CT
  primary, line drop compensation R and X, and the tap change limit per
  solution. The tap position is OpenDSS's to choose during the solve, and the
  overlays show what it settled on. Importing a `.dss` file brings a
  transformer that has a `RegControl` on it back as a regulator rather than as
  a plain transformer.
- **Fuses, reclosers and relays** (++f++, ++o++, ++y++). Each is a switch plus
  the control that watches it, kept together as one element: fuse link and
  rated current; recloser pickups, fast and delayed curves, fast operations
  and shots to lockout; relay pickups and IEEE inverse curves, with `none` as
  a real option for the ground unit. Right-click or double-click blows a fuse
  or opens a recloser or relay, and everything downstream goes dead. Curve
  choices are limited to the ones the engine ships, because naming any other
  stops the solve outright. OpenDSS runs protection in fault and time-domain
  studies, so in a snapshot these are closed switches with ratings.
- **Time-current curves** (Graph tab → **Protection**). Every fuse, recloser
  and relay in the circuit, plotted on log-log paper with a dashed line at the
  prospective 3φ fault current at each device's own downstream bus — the fault
  it exists to clear. Hovering reads out what each curve would do at that
  current; clicking a device in the legend takes it off the plot. The curves
  are the engine's own `TCC_Curve` objects scaled by each device's pickup, and
  the fault currents come from the same study the Fault overlay uses, so the
  plot agrees with both. Past the end of a curve's data a faint dotted line
  carries it on flat, which is what the engine does and is usually where the
  fault current lands.
- **Coordination checks.** Running the study also writes findings into the
  Problems list: a device whose pickup sits above the fault current available
  at its own bus (it would never trip), a pair in series where the upstream
  device operates within 0.25 s of the one below it (it may clear the fault
  first and take out more of the feeder), and a switch whose fault duty exceeds
  its interrupting rating. Which device is upstream of which comes from walking
  the circuit outward from the source, so it follows the drawing; an open
  switch breaks the path, as it does electrically.
- **Interrupting rating** on breakers, fuses, reclosers and relays, and a table
  under the Protection plot listing every switch that has no curve — a breaker
  carries no protection of its own, so it never appears in the plot, but it
  still has to break whatever fault reaches it.

### Changed

- **The components column collapses to symbols when you narrow it.** Dragging
  it in used to shrink the symbols and clip the names; now the symbols keep
  their size and the names give way entirely, leaving a tidy icon strip (every
  button still names itself and its key on hover). The column also starts a
  little wider, so the longest names fit without being cut.
- **The relay is drawn the way a one-line draws it**: the breaker in the line,
  the device number (51, or 51N with a ground unit) in its own circle beside
  it, and a dashed trip link between them.
- **Startup names the frontend build it is serving**, and when it was made.

### Fixed

- **A new build is no longer hidden behind the browser cache.** `index.html`
  names the hashed bundle and went out with no cache directives at all, so a
  browser could keep serving the previous build after an upgrade. It is now
  revalidated on every load.
- **Letters inside symbols are the size they were meant to be.** Several were
  set with an SVG `font-size` attribute, which the stylesheet's `font`
  shorthand overrides, so they rendered at the shorthand's size — the PV in the
  palette icon spilled outside its circle.

## 0.5.4 — 2026-09-07

### Fixed

- **A refused solve is no longer silent.** A load pointing at a load shape
  that no longer exists (or two elements sanitising to the same OpenDSS name)
  passed validation, so Solve stayed enabled, and then every snapshot and
  time-series run was refused by the engine with no message, no result and
  no overlays. Validation now reports those errors in the Problems list
  while you draw, a refused run puts its reasons there too and says so in a
  toast, and the time-series bar keeps showing why the last run produced
  nothing until you change the circuit or run again.

## 0.5.3 — 2026-09-06

### Fixed

- **Wires meet the symbols again.** Hiding the terminal dots in 0.5.2
  exposed a gap that had always been there: a wire starts at the outer edge
  of its terminal, and the terminals sat half outside the symbol, so every
  wire began half a dot away from the stub it belonged to. Terminals now sit
  flush inside the symbol's edge and the wire lands on the stub.

## 0.5.2 — 2026-09-06

### Changed

- **Every attach point fades out until it matters.** The grey terminal dots
  on all symbols, not only busbars, now appear when you hover or select the
  symbol or while a wire is being routed, and are invisible otherwise. They
  stay hit-testable, so a drop still lands on one.
- **Source and line names no longer sit on their own line.** An upright
  source's name goes beside the symbol, like breakers and transformers; a
  line's name goes beside a mostly-vertical line and above a mostly-horizontal
  one.

- **The side panels resize and collapse.** Drag the inner edge of the
  component palette or the properties panel to change its width, or click the
  chevron to fold it to a thin strip; both remember their state, like the
  bottom panel already did.

## 0.5.1 — 2026-09-05

### Changed

- **Busbar attach points are hidden until they matter.** The row of circles
  along a busbar now appears only while you hover the bar or are routing a
  wire (dragging a new one, or moving an end), and fades out otherwise.
- **Breaker and transformer names sit beside the symbol** instead of under
  it, where they always crossed the line leaving the device. When the symbol
  is rotated on its side the label returns to below, which is clear again.

## 0.5.0 — 2026-09-05

### Added

- **Save circuits in the browser.** Save (Ctrl+S) keeps the whole project in
  the browser's own storage under a name: the first save asks for one, later
  saves are silent. Save as… makes a copy, and Open… (Ctrl+O) lists what is
  saved with rename, delete and export. Saved circuits live in that browser
  on that device and are never uploaded; clearing site data removes them.
  The old file round-trip is still there as Export .json and Import (inside
  the Open dialog) for moving a project between machines or keeping a backup.
- **A permanent plan corner** in the toolbar on hosted instances, showing
  the plan name and its links (for example "Guest plan · Sign in"), so the
  way to sign in survives dismissing the banner. Banner dismissals are now
  remembered per plan, and the banner no longer repeats the storage note.

## 0.4.0 — 2026-09-05

Nothing here changes a local install. This release is the "worker contract":
the three generic reverse-proxy features a hosted gateway needs from the app,
each inert unless an operator turns it on. The app still has no user concept;
see [docs/hosted-service.md](docs/hosted-service.md) for the service it
enables and [docs/deployment.md](docs/deployment.md) for the contract.

### Added

- **Per-request limit tightening from a trusted header.** When
  `OPENDSS_DESIGNER_TRUSTED_LIMITS_HEADER` names a header, the JSON in it
  lowers the size, cost and timeout limits for that request only. It can
  never raise one: the process environment is the ceiling the box was sized
  for, so a proxy bug cannot grant more than the operator allowed. Unset by
  default, so a browser cannot talk a local install into anything.
- **Engine-time reporting.** `X-Engine-Seconds` on every response whose
  handler used the OpenDSS engine, and `engineSeconds` in the final event of
  a time-series stream. Measured on the engine thread, so it is engine time,
  not queue time.
- **Plan description passthrough.** The trusted header may carry a `plan`
  block (name, message, links). `/api/health` echoes it and the hosted-instance
  banner renders it, so a gateway can show "Free plan · 12 of 20 min used ·
  Upgrade" without the app knowing what an account is.
- **`X-Request-ID` passthrough.** A well-formed incoming id is echoed on the
  response and attached to every JSON log line, including lines written from
  the engine thread, so a proxy log and a worker log can be joined.

### Changed

- Limit messages name the caller's plan ("the Free plan is limited to 500")
  when a gateway supplies one, and keep saying "the public demo" otherwise.
- `/api/health` `limits` now includes `maxTimeseriesCost`.

## 0.3.0 — 2026-09-04

### Fixed

- **Starting a new circuit no longer destroys your unsaved work.** The autosave
  subscribed to every store change with no filter, so `New` (and `Open`, and
  `Import`) cleared the editor and then, 800 ms later, wrote that *empty*
  circuit over the only copy of the previous session's work. It now refuses to
  overwrite a recovery copy with an empty document, and skips the write
  entirely when nothing about the circuit actually changed.
- **Undo no longer walks into the previously open circuit.** `Open` left the
  old document's undo history in place, so Ctrl+Z after opening a project
  reverted edits belonging to a different circuit. History is now cleared
  wherever a document is loaded.
- **Autosave works for large circuits again.** It lived in `localStorage`,
  which is capped near 5 MB per origin — a circuit with about three
  15-minute-year loadshapes exceeded it, and the resulting error was swallowed,
  so the people with the most to lose had no protection and no warning. Autosave
  now uses IndexedDB, falling back to `localStorage` where unavailable.

### Changed

- **Licence changed from MIT to AGPL-3.0-or-later.** The tool stays free to
  use, modify and self-host, including commercially. The one obligation added
  is the AGPL's network clause: if you run a *modified* version and let other
  people use it over a network, you must make those modifications available to
  them. Running an unmodified copy for yourself or your organisation carries no
  such obligation, and self-hosting remains a first-class supported path — see
  `NOTICE` for the reasoning and `docs/deployment.md` for the templates.
  Releases up to and including 0.2.0 remain available under MIT.
- **Project files now carry a checked format version.** The `version` field was
  written but never read, so a project saved by a newer build opened silently
  in an older one and lost anything it did not recognise on the next save. The
  version is now validated, malformed files fail with a readable message, and a
  document from the future opens with an explicit warning.
- **Element ids are now random rather than time-based**, so ids generated in
  different sessions cannot collide. Existing files are unaffected.

## 0.2.0 — 2026-09-01

Everything here is opt-in. `pip install opendss-designer` and run it as before
and nothing below applies: demo mode is off by default, and every limit is
unset in local mode.

### Added

- **Demo mode** (`--demo`, or `OPENDSS_DESIGNER_MODE=demo`) for running a
  public instance: caps on circuit size, request size, import size, solver
  queue depth and time-series cost; bounded on-disk caches; rate-limited
  outbound data fetchers; no interactive API docs. Size limits appear in the
  Problems list as ordinary validation errors while you draw, rather than as a
  failure when you press Solve. See [docs/deployment.md](docs/deployment.md).
- **Sample circuits**, in a Samples dropdown in the toolbar: a demo substation
  and a radial feeder with PV, storage and a daily load shape.
- **`Dockerfile`** building a single-session container, and `--host` / `$PORT`
  / idle-shutdown support so one can be run per visitor.
- **Deployment and security documentation**, plus a `SECURITY.md`.
- Security headers on every response, and structured logging (JSON with
  `OPENDSS_DESIGNER_LOG_JSON=1`) for hosted instances.

### Unchanged for local use

Demo mode adds limits; it never removes features. Every endpoint, element type
and analysis works exactly as before, `--port` still picks the next free port
if busy, and a `PORT` environment variable set for something else does not
relocate your install. The one deliberate change: importing a `.dss` file now
skips trailing `solve`/`export`/`show` lines with a warning instead of running
them, which does not affect the diagram it builds.

### Fixed

- **The OpenDSS engine no longer changes the process working directory.**
  Setting the engine's data path chdir'd the whole process, so every relative
  path in the program silently resolved somewhere else afterwards.
- **A time-series run no longer holds every sample in memory.** Long runs
  bucketed only at the end, so a yearly run allocated steps x elements floats;
  the envelope is now accumulated as the run goes. Fixing the bucket size up
  front also keeps the time axis aligned with the data when a run is cancelled.
- `config/linecodes.csv` now ships inside the wheel. A `pip install` previously
  loaded **zero** conductor presets unless you happened to have a repo checkout
  and the right working directory.
- The time-series progress queue is bounded, so a backgrounded browser tab no
  longer lets events accumulate without limit.
- A busy solver returns 503 with `Retry-After` instead of parking request
  threads until the whole app stops responding.

## 0.1.3 — 2026-09-01

### Security

Users of 0.1.2 and earlier should upgrade. The static-file fix below is
exploitable against a local install by any web page you visit while the app is
running.

- **Fixed arbitrary file read in the static-file handler.** The single-page-app
  fallback joined the request path onto the static directory without checking
  containment, so `GET /C:/Windows/win.ini` (or a percent-encoded `..`
  traversal) returned any file the server process could read. Paths are now
  resolved and required to stay inside the static directory.
- **Added `Host` header validation.** The server binds `127.0.0.1`, but without
  host checking a malicious page could reach it by pointing its own domain at
  `127.0.0.1` (DNS rebinding). Only loopback names are accepted; deployments set
  `OPENDSS_DESIGNER_ALLOWED_HOSTS`.
- **Hardened `.dss` import.** Reference checking previously ran only on the file
  defining the circuit, so a second selected file could `Redirect` to, or `Save`
  over, anything on the server. Now every uploaded file is checked; file
  references are rewritten to their base name so no path can leave the import's
  temporary directory; file-writing and process-spawning commands (`save`,
  `export`, `show`, `docmd`, …) are refused; and `mult=(file=…)` style
  references, which the old check did not look at, are covered.
- **Disabled unused OpenDSS capabilities.** `AllowEditor` and `AllowChangeDir`
  defaulted to on; with `AllowDOScmd` they are now explicitly off, so an
  imported script cannot spawn an editor, run a shell command, or move the
  server's working directory.
- **Allowlisted element property values.** `conn`, `units` and `dispatch` were
  interpolated into OpenDSS commands verbatim, letting a crafted circuit append
  extra properties to its own elements. Non-finite numbers (JSON `1e999`) and
  out-of-range phase counts are now rejected too.
- **Stopped leaking server details to the browser.** Responses no longer include
  the absolute path of `linecodes.csv` or the generated command list, temporary
  paths are redacted from OpenDSS error messages, and an unexpected failure
  during a time-series run reports a generic message instead of the raw
  exception.

### Fixed

- `/api/health` no longer waits on the OpenDSS engine, so it still answers while
  a long solve is running (a health check used to hang behind it).
- `redirect sub/codes.dss` now resolves to the matching selected file instead of
  failing to compile.
- An unusable uploaded file name (`..`) returns a clear error rather than a 500.
- Unknown `/api/*` routes return 404 instead of the app's HTML with a 200.

## 0.1.2

- Shape-preserving routing points; drag-to-re-route; grid-snap fix for symbol
  terminals; macOS SIGILL fix (FP traps re-masked when entering the DSS library).

## 0.1.1

- Single dedicated OpenDSS engine thread (fixes a CI segfault); full component,
  analysis, shapes and time-series documentation.

## 0.1.0

- Initial release.
