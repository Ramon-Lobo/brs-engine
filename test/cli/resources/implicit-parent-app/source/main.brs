sub Main()
    print "=== Implicit Parent Repro ==="
    k = CreateObject("roSGNode", "Maker")
    print "init: "; k.callFunc("initInfo")

    n = k.callFunc("mk")
    print "callFunc: "; descOf(n, k)

    k.trig = 1
    print "observer: "; k.callFunc("obsInfo")

    c = k.callFunc("mkContent")
    print "content: "; descOf(c, k)

    ' The creator's removeChildren does not drop the back-pointer of a node it never held.
    k.callFunc("clr")
    print "after creator removeChildren: "; descOf(n, k)

    ' Appending elsewhere replaces it; removing from there leaves no parent.
    o = CreateObject("roSGNode", "Group")
    o.appendChild(n)
    print "appended elsewhere, parent is new = "; n.getParent().isSameNode(o)
    o.removeChild(n)
    print "after removeChild: "; descOf(n, k)

    ' Appended to the creator and removed again: no parent either.
    n2 = k.callFunc("mk")
    k.appendChild(n2)
    print "appended to creator: "; descOf(n2, k)
    k.removeChild(n2)
    print "after creator removeChild: "; descOf(n2, k)

    ' No component scope here (the main thread): nothing to point at.
    x = CreateObject("roSGNode", "Group")
    print "main thread: "; descOf(x, k)

    s = CreateObject("roSGNode", "MakerScene")
    print "scene root: "; s.callFunc("info")
    print "=== Implicit Parent Repro Complete ==="
end sub

function descOf(n as object, creator as object) as string
    p = n.getParent()
    if p = invalid then return "p=inv"
    r = "p="
    if p.isSameNode(creator) then r += "creator" else r += p.subtype()
    if creator.findNode(n.id) <> invalid then r += " find=T" else r += " find=F"
    r += " cc=" + creator.getChildCount().toStr()
    return r
end function
