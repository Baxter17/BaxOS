# Vorlage: Video-Brief für ein Motion-Design-Reel

Ersetze alles in <spitzen Klammern>. Der Videotyp bestimmt Aufbau, Länge und Tempo (`videotypen.md`): Zeilen zu Takt, Tempo-Kurve, Schlägen und höchstens 2 s je Bildidee gelten für die geschnittene Produkt-Animation. Bei anderen Typen ersetzt du sie durch die Regeln des Typs und lässt nichts stehen, was ihm widerspricht. Überschriften und Reihenfolge bleiben. Die Länge richtest du nach dem Kanon in `marke-immomvp.md`: Story-Reel 15 s (Standard), Bumper 6 s, Master 30 s, Film 60 s nur auf ausdrücklichen Wunsch.

---

/remotion-best-practices

VIDEO-BRIEF · <THEMA>
VIDEOTYP: <Produkt-Animation | Story | Dialog | Wissen>
GRUND: <ein Satz, warum dieser Typ>
<Diese Zeile löschen. Nur wenn Thomas ausdrücklich ein ruhiges Format verlangt hat, steht hier die Markierung für ruhige Formate aus dem Skill.>

AUFTRAG
Baue im Remotion-Projekt <ordner> in deinem Arbeitsordner die neue Komposition „<Name>“: ein Motion-Design-Reel, <ein Satz>. Nutze die Bausteine in src/bausteine, fehlende baust du dort wiederverwendbar. Rendere mit remotion_rendern als MP4 mit Ton.
Gibt es noch kein Remotion-Projekt und ist der Arbeitsordner ein eigenes Video-Projekt (keine andere App), leg eins an mit: npx create-video@latest --yes --blank --no-tailwind <ordner>
Logo: <immomvp-logo.svg im Video-Projekt | Baustein <ID>>. Ins public-Ordner kopieren, nie nachzeichnen. Fehlt es, melden.

ZIEL UND GEFÜHL
- Ziel: <Launch | Funktion | Anzeige>
- Kernaussage: <ein Satz>
- Gefühl: <zwei bis drei Wörter>

GESCHICHTE (Story-Reel 15 s; bei Story, Dialog und Wissen der Aufbau aus videotypen.md)
- Hook, 0–2 s: <Wort oder Bild, das sofort packt>
- Problem, 2–6 s: <das Problem des Vermieters in einem Bild>
- Wende, 6–11 s: <wie ImmoMVP es löst, eine echte Funktion>
- Lösung und Claim, 11–15 s: <Ergebnis, dann Endcard, höchstens 2,5 s>

IDEE
<Drei bis fünf Sätze: der durchgehende Faden (Motiv, das jede Szene verbindet und im Logo landet), die Aussage und woher die Energie kommt.>

STIL AUS DER BIBLIOTHEK
- Grundlage: <Karten-IDs der Referenz und der angesehenen Vergleichsvideos>
- Schnitt: Median alle <X> s. Dieses Video schneidet im Mittel alle <Y> s, harte Schnitte auf <Schlägen | Taktstrichen>.
- Tempo-Kurve: Hook <dicht, Schnitt auf jedem Schlag> · Problem <alle 1 bis 2 Schläge> · Atempause <Frame von–bis, ein Bild hält 2 bis 4 Schläge> · Aufbau <Abstände 4, 2, 1 Schlag> · Höhepunkt <Frame von–bis, Schläge und Achtel> · Endcard ruhig.
- Hook-Muster: <was in der ersten Sekunde passiert>
- Techniken, die wir übernehmen: <etwa Typo-Schläge, Formverwandlungen, Partikel, Laufschrift, Masken, Farbflächen im Wechsel, Kamera, Bewegungsunschärfe>
- Farbwelt: <etwa dunkel mit Vollflächen in Blau, Weiß und einer kräftigen Zweitfarbe>
- Bildaufbau und Schrift: <etwa randvoll, Schlagwörter 140 bis 220 px>
- Bausteine aus src/bausteine: <etwa Punkt, Typo-Schlag, Schockwelle, Endcard>

FIGUREN
<keine | je Figur: Baustein, Karte des Clips, in welchen Szenen und wo im Bild. Content holt die Clips mit clip_holen.>

TECHNIK (FEST)
- 1080 × 1920 px, 30 fps, <N> Frames = <S> s.
- Takt: <120> BPM. 1 Schlag = <15> Frames, 1 Takt = <60> Frames. Auf jedem Schlag passiert etwas, außer in der Atempause. Szenen unterschiedlich lang, nie drei gleich lange hintereinander.
- Alles aus useCurrentFrame() mit interpolate() und spring(). Keine CSS-Animationen. Zufall nur mit random('name').
- Schrift: Inter über @remotion/google-fonts/Inter, Gewichte 400 bis 900. Schlagwörter 140 bis 220 px, Nebentexte mindestens 32 px. Zahlen mit tabular-nums.
- Bewegungsunschärfe mit @remotion/motion-blur nur an schnellen Bewegungen, 4 bis 6 samples.
- Kein Bild steht länger als 1 s still, keine Bildidee länger als 2 s. Die ganze Fläche ist genutzt.

TON
- Musik: <Stimmung, Instrumente>, etwa <BPM> BPM, <Verlauf passend zur Tempo-Kurve, etwa Break bei 6 s, Drop bei 11 s>, <was vermeiden>, ohne Gesang. Mit klang_erzeugen (art musik, dauer <S>, ordner <ordner>/public) erzeugen und mit <Audio> einbinden. Der Klang-Baustein der Marke kommt von selbst dazu.
- Schläge: klang_erzeugen legt <name>.takt.json neben die Musik. Szenengrenzen, Schnitte und Akzente auf diese Schläge schieben (Frame = Math.round(Sekunde × 30)), Wende und Höhepunkt auf taktanfaenge. Die Frames unter SZENEN sind der Plan, die gemessenen Schläge gehen vor.
- Akzente: <Whoosh oder Hit auf Schnitt X, Y>, je eine kurze Beschreibung, mit klang_erzeugen (art geraeusch).
- Keine Stücke aus dem Netz.

MARKE
- Fest: Logo unverändert, Inter, Akzentblau #0A84FF als Signatur, nur freigegebene Sätze, keine erfundenen Funktionen oder Zahlen.
- Frei: <welche kräftigen Farben, harte Schnitte, Überschwingen, Kamera>
- Bausteine, die gelten: <Logo-Baustein … | keine>. Alle anderen Bausteine gelten für dieses Reel nicht.

ERZÄHLER
Kernaussage: <ein Satz: was weiß oder tut der Vermieter nach dem Reel? Etwa: Warmmiete ist Kaltmiete plus Nebenkosten und Heizung, darum nennst du im Inserat beides.>
<„ohne“, oder: Stimme (ID aus stimmen_liste) und der ganze Sprechtext am Stück, aus der Kernaussage geschrieben, bevor es Szenen gibt. Er erklärt das Thema wie ein Freund, der sich auskennt: was es bedeutet, warum es wichtig ist, was man tun soll. Themenwörter wie Kaltmiete sind erwünscht. Nie beschreiben, was sich im Bild bewegt („der Ball rollt rein“), keine Bildzeile Wort für Wort nachsprechen. Alltagssprache, Du-Form, kurze Sätze. Kein „Punkt 1“, „erstens“ oder „Schritt 2“, keine Anführungszeichen, kein „wie du hier siehst“. Test: Wer nur den Ton hört, versteht das Thema.>
Verteilung: <S1: „erster Satz …“ · S2: … – erst nach dem Text oben aufteilen>

DIALOG
<Nur beim Videotyp Dialog, sonst „ohne“. Form: Chatverlauf | Telefonat | Figuren. Personen: je Name, Seite im Bild, Farbe, was sie will, Stimmen-ID (bei Chatverlauf „ohne Stimme“).>
1. <Name>: <Satz wörtlich> · <Frame von–bis> · <Reaktion oder Pause danach>
2. …

SZENEN
S1 · Frame <von>–<bis> · Hook
<Bildidee in einem Satz. Texte wörtlich mit Größe. Was auf welchem Schlag (Frame) passiert. Schnitt.>

S2 · …

S<n> · Frame <von>–<bis> · Endcard
<Faden landet im Logo. Master-Claim „Dein ganzes Portfolio. Ein ruhiges Cockpit.“, darunter immomvp.de. Auch hier bewegt sich etwas bis zum letzten Frame.>

FAKTEN
<keine, oder je Zeile ein Fakt:>
F1: <Tatsache wörtlich, wie sie im Video steht>
F2: <…>
Jede Tatsache außer den Demo-Zahlen und den Sätzen aus marke-immomvp.md steht hier. Marketing belegt sie mit quellen_belegen, während Content baut.

PRÜFEN, BEVOR DU RENDERST
1. Standbilder mit npx remotion still <Komposition> out/check-<frame>.png --frame=<frame> bei <Frames, je Szene eins>. Jedes mit Read ansehen.
2. Prüfen:
   - Jedes Bild ist randvoll, nichts ist abgeschnitten.
   - Kein Text ist kleiner als 20 px, Schlagwörter sind groß.
   - Auf jedem Schlag passiert etwas, außer in der Atempause.
   - Die Schnitte liegen auf den Schlägen aus <name>.takt.json, die Szenen sind unterschiedlich lang.
   - Der Faden ist sichtbar.
   - Das Logo ist unverändert.
3. Beheben und noch einmal prüfen.
4. Rendern mit remotion_rendern (projekt <ordner>, komposition <Komposition>). Das Werkzeug legt die Video-Karte selbst in die Medien.

ABGABE
- Mit video_bewerten (karte von remotion_rendern, brief: <ID dieses Briefs>) bewerten lassen.
- Meldet der Kritiker nur fehlende Quellen, nicht neu rendern: das belegt Marketing. Unter „Offen“ nennen.
- Bei „nachbessern“ umsetzen, neu rendern und wieder bewerten lassen, bis die Mindestlatte erreicht ist. Es gibt keine Grenze für Runden.
- Nennen:
  - Video-Karte und letzte Note
  - Beschreibung der Musik, so wie sie erzeugt wurde
  - geänderte Dateien
  - was offen bleibt
  - die Vorschläge des Kritikers für die Vergleichs-Bibliothek
