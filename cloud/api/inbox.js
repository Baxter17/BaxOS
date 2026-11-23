// /api/inbox: Einzelheiten in _lib.js
import { inbox, handle } from './_lib.js'

export default (request) => handle(inbox, request)
