---
description: The geographic view in OpenDSS Designer - a circuit on a map at its bus coordinates, with OpenStreetMap or your own tiles, coordinate systems from State Plane to UTM, and results coloured on the ground.
---

# The map

**Map**, at the top right of the drawing (or **View → Map**), shows the circuit where its
coordinates put it, the way a utility planning tool's map does: lines along
their routes, buses as dots, each kind of device as a small mark where it
connects, loads and DER fanned out around their bus, over an OpenStreetMap
background. **One-line** goes back to the diagram. Both are views of the same
circuit; an edit in one is there in the other.

The overlays work on the map too: **Voltages** colours buses and the lines
leaving them, **Loading** colours lines by how loaded they are, **Phases** by
the phases they carry. Hover over anything for its results.

## What you can do there

- **Select** an element by clicking it (Shift-click adds to the selection)
  and edit it in the properties panel.
- **Move** a bus: select it, then drag it. One undo step puts it back.
- **Type coordinates in** on the **Elements** tab, which gains X and Y
  columns (Longitude and Latitude for a geographic system) once the circuit
  has any. Clear a cell to take an element's coordinate away so it is placed
  from its neighbours again; the filter `x=` lists everything without one.
  Only bus coordinates are written to an exported `.dss` file.
- **Pan** by dragging the map, **zoom** with the wheel, **Fit** to see it all.

Placing and wiring new elements stays on the one-line, where the terminals
are.

- **Bend a line**: double-click it on the map to add a bend there. Select
  the line to see its bends; drag one to move it, double-click one to take it
  out. Bends are the line's route, the same as a GIS import brings.

## The map wizard

A circuit drawn by hand has no coordinates, so the map starts empty.
**Open the map wizard** (in the empty map's message, the **Map wizard**
button on the map's toolbar, or **View → Map wizard…**) puts it on the
ground in three steps, in a panel beside the map:

1. **Site.** Say where the facility is: **Click on the map** and click the
   site, type **Latitude, longitude** (decimal degrees, as copied from a
   web map), or **Search** an address or place name. Search sends what you
   type to OpenStreetMap's Nominatim service, so leave it out for a site
   whose address should stay private. A red pin marks the site.
2. **Place.** **Lay out** places everything not yet placed, either
   - *from the one-line drawing*: its arrangement kept, scaled to **Across**
     metres and turned by **Turn** degrees about the site (once two or more
     elements are placed, the drawing is fitted to them instead), or
   - *from the line lengths*: things joined with no line between them (a
     switchgear lineup, a substation) kept together, and those groups spaced
     so the straight distance between them follows the cable between them.

   Or place by hand: pick an element in **Not placed** and click the map;
   the list moves on to the next. The list is the busbars, the elements a
   line ends on, and transformers, regulators and the source. Breakers and
   fuses between them sit midway, and loads and DER fan out around what they
   hang from. **Pin another element** gives anything else a place of its
   own, a generator yard across the road, say. Everything placed can be
   dragged (select it first), moved again or removed from the **Placed**
   list. Lay out only fills in what is missing; **Clear coordinates** starts
   over.
3. **Lengths.** Each line's entered length beside its distance on the map,
   bends included, with the difference. Map positions never change a
   result. Tick a line and **Use the map length** to make its length the map
   distance, in the line's own units.

The wizard writes latitude and longitude (`EPSG:4326`) unless the circuit
already has a coordinate system, in which case it writes in that. Each
layout, placement or length update is one undo step. Coordinates belong to
the base case: with a scenario open the wizard offers to return to it.

## Where the coordinates come from

- A `.dss` file's `BusCoords` or `LatLongCoords`, kept exactly as written.
- GIS layers imported with **File → Import from → GIS layers or CSV tables**,
  which also bring each line's route.
- A model converted from CYME or Synergi, when the source model has them.

Anything without a coordinate of its own is placed from what it connects to:
a transformer or switch midway between its buses, a bus the file gave no
coordinate between the buses around it. The status line says how many
elements are on the map.

## Coordinate systems

Feeder models rarely use latitude and longitude. State Plane feet and UTM
metres are more usual, and the numbers alone do not say which. **File →
Project properties → Coordinate system** does:

- pick from the list — every NAD83 State Plane zone in feet and metres
  (including the HARN and 2011 realisations), UTM on NAD83 and WGS 84, and
  more — or type its EPSG code (`EPSG:2223`, or just `2223`);
- or paste a proj4 string or a WKT definition (a shapefile's `.prj` is one).

A `LatLongCoords` import is WGS 84 (`EPSG:4326`) automatically, and so is
GeoJSON; a shapefile brings its `.prj`. Coordinates with no system are
drawn on a plain grid, north up, with no background, and the map offers to
set one.

## The background

The **Map** selector on the map's toolbar chooses the tiles:

- **OpenStreetMap** (the default), credited in the corner as its licence asks;
- **Custom tiles…** — any XYZ tile URL, such as a satellite layer or your
  own utility's tile server, written as `https://…/{z}/{x}/{y}.png`
  (`{s}` picks a subdomain a, b or c);
- **None**.

The choice is remembered in this browser. Tiles are fetched by your browser
straight from the tile server; OpenDSS Designer's own server never sees
them.
