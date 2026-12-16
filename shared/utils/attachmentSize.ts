/**
 * How big a file on a card may be. The server refuses anything bigger, and the
 * app says so before it sends the file, rather than after.
 */
export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
