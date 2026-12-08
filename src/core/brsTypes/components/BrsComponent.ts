import { BrsType } from "..";
import { MemberStore } from "../Boxing";
import { BrsBoolean, BrsInvalid } from "../BrsType";
import { Callable } from "../Callable";
import { BrsInterface } from "../interfaces/BrsInterface";
import { BrsDevice } from "../../device/BrsDevice";

/** The method surface shared by every instance of one component class (see {@link BrsComponent.ensureMethods}). */
interface MethodTable {
    readonly methods: Map<string, Callable>;
    readonly interfaces: Map<string, BrsInterface>;
}

/**
 * One table per component constructor, filled by the first instance that needs its methods.
 * `null` records that the class cannot share (it registers methods that close over the instance).
 */
const classMethodTables = new Map<Function, MethodTable | null>();

/** No method was looked up yet: `buildMethods` has not run. */
const MethodsPending = 0;
/** `methodMap` / `interfaceMap` belong to this instance. */
const MethodsOwn = 1;
/** `methodMap` / `interfaceMap` are the class table: copied before any change (see `ownMethodMaps`). */
const MethodsShared = 2;

export class BrsComponent {
    protected readonly componentName: string;
    // Created on first registration, so components that never get methods (e.g. boxed values) stay light.
    private methodMap?: Map<string, Callable>;
    private interfaceMap?: Map<string, BrsInterface>;
    // Method-style Callables bound to this instance, created on first lookup of each method.
    private boundMethods?: Map<string, Callable>;
    private filter: string = "";
    private methodState = MethodsPending;
    protected references: number;
    protected returnFlag: boolean;

    constructor(name: string) {
        this.componentName = name;
        this.references = 0;
        this.returnFlag = false;
    }

    /**
     * Hook for components that build their method surface lazily. Overridden to call
     * `registerMethods`/`appendMethods`; runs at most once per instance, on the first method or
     * interface lookup (see {@link ensureMethods}). The default is a no-op — components that register
     * their methods eagerly in their constructor are unaffected.
     *
     * When everything it registers is method-style (see `Callable.isMethodStyle`) it runs only once
     * per class: the result becomes the table every instance of that class shares, so it must not
     * depend on the state of the instance it runs on.
     */
    protected buildMethods(): void {
        // Overridden by subclasses that defer method construction.
    }

    /**
     * Ensures the method surface is available before the method/interface maps are consulted. Cheap
     * (an integer check) after the first call.
     *
     * The first instance of a class runs {@link buildMethods}. If that registered only method-style
     * Callables, and the instance had registered nothing in its constructor, the maps become the
     * class table and later instances point at them instead of building their own. Any other class
     * keeps one set of maps per instance.
     */
    protected ensureMethods() {
        if (this.methodState !== MethodsPending) {
            return;
        }
        const table = classMethodTables.get(this.constructor);
        if (table && this.methodMap === undefined && this.interfaceMap === undefined) {
            this.methodMap = table.methods;
            this.interfaceMap = table.interfaces;
            this.methodState = MethodsShared;
            return;
        }
        const registeredEagerly = this.methodMap !== undefined || this.interfaceMap !== undefined;
        this.methodState = MethodsOwn;
        this.buildMethods();
        if (table !== undefined || registeredEagerly) {
            return;
        }
        if (this.methodMap && this.interfaceMap && allMethodStyle(this.methodMap)) {
            classMethodTables.set(this.constructor, { methods: this.methodMap, interfaces: this.interfaceMap });
            this.methodState = MethodsShared;
        } else {
            classMethodTables.set(this.constructor, null);
        }
    }

    /** Gives this instance its own copies of the class table before a change to its method surface. */
    private ownMethodMaps() {
        if (this.methodState === MethodsShared) {
            this.methodMap = new Map(this.methodMap);
            this.interfaceMap = new Map(this.interfaceMap);
            this.methodState = MethodsOwn;
        }
    }

    /** The interfaces this component implements, keyed by lowercase name. */
    get interfaces(): ReadonlyMap<string, BrsInterface> {
        this.ensureMethods();
        this.interfaceMap ??= new Map();
        return this.interfaceMap;
    }

    /**
     * Returns the name of the component, used to create instances via `createObject`.
     * @returns the name of this component.
     */
    getComponentName(): string {
        return this.componentName;
    }

    /**
     * Determines if this component implements the specified interface.
     * @param interfaceName the name of the interface to check.
     * @returns true if the component implements the interface, false otherwise.
     */
    hasInterface(interfaceName: string) {
        this.ensureMethods();
        return this.interfaceMap?.has(interfaceName.toLowerCase()) ?? false;
    }

    /**
     * Sets a filter to limit method lookups to a specific interface.
     * @param interfaceName the name of the interface to filter by.
     */
    setFilter(interfaceName: string) {
        this.filter = interfaceName.toLowerCase();
    }

    /**
     * Registers methods for the specified interfaces.
     * @param interfaces a record mapping interface names to arrays of Callables.
     */
    protected registerMethods(interfaces: Record<string, Callable[]>) {
        this.ownMethodMaps();
        this.interfaceMap ??= new Map();
        for (const [interfaceName, methods] of Object.entries(interfaces)) {
            const methodNames = new Set<string>();
            for (const m of methods) {
                if (m.name) {
                    methodNames.add(m.name);
                }
            }
            this.interfaceMap.set(interfaceName.toLowerCase(), new BrsInterface(interfaceName, methodNames));

            this.appendMethods(methods);
        }
    }

    /**
     * Given a list of methods, appends all of them to the component.
     * @param methods List of Callables to add
     */
    appendMethods(methods: Callable[]) {
        this.ownMethodMaps();
        this.methodMap ??= new Map();
        for (const m of methods) {
            const name = (m.name || "").toLowerCase();
            this.methodMap.set(name, m);
            this.boundMethods?.delete(name);
        }
    }

    /**
     * Given a list of methods, overrides existing methods in the component.
     * @param methods List of Callables to override
     */
    overrideMethods(methods: Callable[]) {
        this.ownMethodMaps();
        for (const m of methods) {
            if (!m.name || !this.methodMap?.has(m.name.toLowerCase())) {
                continue;
            }
            this.methodMap.set(m.name.toLowerCase(), m);
            this.boundMethods?.delete(m.name.toLowerCase());
        }
    }

    /**
     * Looks up a method by name, respecting any active interface filter.
     * @param index Method name to look up
     * @returns Callable if found, undefined otherwise
     */
    getMethod(index: string): Callable | undefined {
        this.ensureMethods();
        const method = index.toLowerCase();
        if (this.filter !== "") {
            const iface = this.interfaceMap?.get(this.filter);
            this.filter = "";
            if (!iface?.hasMethod(method)) {
                return undefined;
            }
        }
        const bound = this.boundMethods?.get(method);
        if (bound) {
            return bound;
        }
        const callable = this.methodMap?.get(method);
        if (!callable?.isMethodStyle()) {
            return callable;
        }
        // A method shared by the class: bind it to this instance on first use and keep the result,
        // so repeated lookups return the same Callable (as when every instance owned its methods).
        const mine = callable.bindTo(this);
        this.boundMethods ??= new Map();
        this.boundMethods.set(method, mine);
        return mine;
    }

    /**
     * Returns the current reference count for this component.
     * @returns the number of active references to this component.
     */
    getReferenceCount() {
        return this.references;
    }

    /**
     * Sets whether this component is being returned from a function.
     * @param beingReturned true if the component is being returned, false otherwise.
     */
    setReturn(beingReturned: boolean) {
        // prevent dispose when returning object created inside a function
        this.returnFlag = beingReturned;
    }

    /**
     * Increments the reference count for this component.
     */
    addReference() {
        this.references++;
        if (this.references === 1 && BrsDevice.tracking) {
            const count = BrsDevice.bscs.get(this.componentName) ?? 0;
            BrsDevice.bscs.set(this.componentName, count + 1);
        }
    }

    /**
     * Decrements the reference count for this component.
     * Disposes the component if the reference count reaches zero and it's not being returned.
     * @returns the updated reference count.
     */
    removeReference() {
        this.references--;
        if (this.references === 0 && !this.returnFlag) {
            if (BrsDevice.tracking) {
                const count = BrsDevice.bscs.get(this.componentName);
                if (count) {
                    BrsDevice.bscs.set(this.componentName, count - 1);
                }
            }
            this.dispose();
        }
        return this.references;
    }

    /**
     * Disposes of this component, releasing any resources held.
     */
    dispose() {
        // To be overridden by subclasses
    }
}

/** Represents a BrightScript component that has elements that can be accessed via index. */
export interface BrsCollection {
    /**
     * Returns the set of iterable elements contained in this component.
     * @returns an array of elements contained in this component.
     */
    getElements(): readonly BrsType[];

    /**
     * Retrieves an element from this component at the provided `index`.
     * @param index the index in this component from which to retrieve the desired element.
     * @param isCaseSensitive determinate whether operation of getting should be case sensitive or not.
     * @returns the element at `index` if one exists, otherwise throws an Error.
     */
    get(index: BrsType, isCaseSensitive?: boolean): BrsType;

    /**
     * Sets the element at the provided `index` to the provided `value`.
     * @param index the index in this component at which to set the provided `value`.
     * @param value the value to update at the provided `index`.
     * @param isCaseSensitive determinate whether operation of setting should be case sensitive or not.
     * @param store how a container stores the value (see `MemberStore`).
     */
    set(index: BrsType, value: BrsType, isCaseSensitive?: boolean, store?: MemberStore): BrsInvalid;
}

/** Represents a BrightScript component that has elements that can be iterated across. */
export interface BrsIterable extends BrsCollection {
    /**
     * Determines if the iteration index is at the end of the iterable component.
     * @returns `true` if there are more elements to iterate, otherwise `false`.
     */
    hasNext(): BrsBoolean;

    /**
     * Retrieves the next element in the iteration sequence.
     * @returns the next element in the iteration sequence.
     */
    getNext(): BrsType;

    /**
     * Resets the iteration sequence to the beginning of the iterable component.
     */
    resetNext(): void;

    /**
     * Update the iteration index to the next element in the iteration sequence.
     */
    updateNext(): void;
}

/**
 * Whether every Callable in a method map can be shared by all instances of a class.
 * @param methods the method map a `buildMethods` run produced.
 * @returns true when none of them closes over the instance that built it.
 */
function allMethodStyle(methods: Map<string, Callable>) {
    for (const method of methods.values()) {
        if (!method.isMethodStyle()) {
            return false;
        }
    }
    return true;
}
