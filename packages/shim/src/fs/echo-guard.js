// Track file operations sent to server.
import { normalize } from "../util/path.js";

const ECHO_SUPPRESS_MS = 1500;
const MAX_CONFIRMED_STATS = 8;
// normalized path -> { sentAt, statUnknownAt, confirmedStats }
const recentOps = new Map();
// Number of sent operations at the last time we marked.
const sentOpsAtLastMark = new Map();

let sentOps = 0;

function isRecent(timestamp) {
  return timestamp !== null && Date.now() - timestamp < ECHO_SUPPRESS_MS;
}

function recentOp(norm) {
  const op = recentOps.get(norm);

  if (!op) {
    return null;
  }

  if (isRecent(op.sentAt)) {
    return op;
  }

  recentOps.delete(norm);

  return null;
}

export function markSentOp(path, { replyHasStat = false } = {}) {
  const norm = normalize(path);
  const op = recentOp(norm) || { statUnknownAt: null, confirmedStats: [] };

  op.sentAt = Date.now();

  if (!replyHasStat) {
    op.statUnknownAt = op.sentAt;
  }

  recentOps.set(norm, op);
  sentOps++;
  sentOpsAtLastMark.set(norm, sentOps);
}

export function confirmSentOp(path, reply) {
  const op = recentOp(normalize(path));

  if (!op) {
    return;
  }

  const hasStatOnDisk = typeof reply?.mtime === "number" && !reply.buffered;

  if (!hasStatOnDisk) {
    op.statUnknownAt = Date.now();
    return;
  }

  op.confirmedStats.push({ mtime: reply.mtime, size: reply.size });

  if (op.confirmedStats.length > MAX_CONFIRMED_STATS) {
    op.confirmedStats.shift();
  }
}

export function sentOpCount() {
  return sentOps;
}

export function markedSince(count) {
  const marked = [];

  for (const [path, sentOpsAtMark] of sentOpsAtLastMark) {
    if (sentOpsAtMark > count) {
      marked.push(path);
    }
  }

  return marked;
}

export function isRecentSentOp(path) {
  return recentOp(normalize(path)) !== null;
}

export function isEchoOfSentOp(path, stat) {
  const op = recentOp(normalize(path));

  if (!op) {
    return false;
  }

  const canCompare =
    !!stat && !isRecent(op.statUnknownAt) && op.confirmedStats.length > 0;

  if (!canCompare) {
    return true;
  }

  return op.confirmedStats.some(
    (confirmed) =>
      confirmed.mtime === stat.mtime && confirmed.size === stat.size,
  );
}

export function forgetSentOps() {
  recentOps.clear();
}
