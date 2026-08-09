# Mine ruter

Et statisk kort, hvor du kan indlæse dine egne GPX/TCX/FIT-filer (fra Strava,
Garmin m.fl.) direkte i browseren og se alle dine ture samlet på ét kort.

Alt sker client-side — filerne bliver aldrig uploadet til en server. Parsede
ruter gemmes lokalt i browserens IndexedDB, så de er der igen næste gang du
åbner siden.

## Funktioner

- Indlæs enkeltfiler, mange filer på én gang, eller en hel `.zip`-eksport
- Understøtter `.gpx`, `.tcx`, `.fit` og deres `.gz`-komprimerede varianter
- Filtrér på dato (dobbelt slider) og aktivitetstype (dropdown m. vælg/fjern alle)
- To visninger: individuelle ruter eller heatmap
- Farvelæg ruter efter type, efter år, eller vælg selv én fast farve
- Klik en rute for detaljer + højdeprofil
- Eksportér det filtrerede udvalg som GeoJSON eller GPX
- Filterindstillinger gemmes i URL'en, så du kan dele et bestemt view

## Brug lokalt

```
cd docs
python3 -m http.server 8765
```

Åbn derefter `http://localhost:8765`.

## Hosting på GitHub Pages

Siden ligger i `docs/`, så GitHub Pages kan pege direkte på den mappe uden
noget build-trin. Se repo-indstillinger → Pages → Source: `main` branch, `/docs`-mappen.
