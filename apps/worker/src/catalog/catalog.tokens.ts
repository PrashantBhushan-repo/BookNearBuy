/** Injection tokens for what catalogue jobs need. */
export const DATABASE = Symbol('DATABASE');
export const STORAGE = Symbol('STORAGE');
/** Open Library metadata API: about one request a second. */
export const OPEN_LIBRARY_CLIENT = Symbol('OPEN_LIBRARY_CLIENT');
/** Open Library covers host: its own client, so covers and metadata do not wait on each other. */
export const COVERS_CLIENT = Symbol('COVERS_CLIENT');
