// /api/upload: Einzelheiten in _lib.js
import { upload, handle } from './_lib.js'

// Vercel ruft in der Node-Laufzeit nur benannte HTTP-Methoden im Web-Format (Request → Response) auf.
// Ein „export default“ mit einem Argument gilt dort als altes (req, res)-Format: die Antwort käme nie an (504).
const run = (request) => handle(upload, request)
export { run as GET, run as POST, run as PUT, run as DELETE }
