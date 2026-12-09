/**
 * The nodes that have registered an observer, held weakly, so a scope boundary can say how many of them were
 * freed (see `SGRoot.releaseDetachedState`). Nothing here keeps a host alive.
 */
const hosts = new Set<WeakRef<object>>();

/** Notes a node as an observer host (once per node: callers only register a node when it first subscribes). */
export function noteObserverHost(host: object) {
    if (typeof WeakRef !== "undefined") {
        hosts.add(new WeakRef(host));
    }
}

/**
 * Forgets the hosts that have been collected.
 * @returns How many were freed since the last call, and how many are still alive
 */
export function pruneObserverHosts(): { released: number; alive: number } {
    let released = 0;
    for (const ref of hosts) {
        if (ref.deref() === undefined) {
            hosts.delete(ref);
            released++;
        }
    }
    return { released, alive: hosts.size };
}
