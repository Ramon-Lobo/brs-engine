' Method Reference Probe: what a built-in method is when it is read without being called
' (`f = arr.push`), whether it stays tied to the object it was read from, whether two reads compare
' equal, and what the interface helpers report. Output: PROBE|<case>|<values...>
sub main()
    ' Gives time to reconnect to the debug console, which drops its clients when an app launches.
    sleep(5000)
    print "PROBE|start"
    port = createObject("roMessagePort")
    screen = createObject("roSGScreen")
    screen.setMessagePort(port)
    scene = screen.createScene("Scene")
    screen.show()

    x = [1]
    y = [1, 2, 3]
    a = { one: 1 }
    b = { one: 1, two: 2, three: 3 }
    n1 = createObject("roSGNode", "Node")
    n2 = createObject("roSGNode", "Node")
    n1.createChild("Node")

    readType("array", x, y)
    readType("node", n1, n2)
    aaRead(a, b)
    callLater(x, y)
    callLaterNode(n1, n2)
    compare("array", x, y)
    compare("node", n1, n2)
    interfaces(x, a, n1)
    boxed()
    print "PROBE|done"
end sub

function show(v as dynamic) as string
    t = type(v)
    if t = "<uninitialized>" then return "uninit"
    if v = invalid then return t + ":invalid"
    if t = "String" or t = "roString" then return t + ":" + v
    if t = "Integer" or t = "roInt" or t = "roInteger" then return t + ":" + v.toStr()
    if t = "Boolean" or t = "roBoolean" then return t + ":" + v.toStr()
    return t
end function

sub readType(label as string, p as object, q as object)
    try
        if label = "array" then f = p.count else f = p.getChildCount
        print "PROBE|read." + label + "|" + show(f)
    catch e
        print "PROBE|read." + label + "|error " + e.number.toStr() + " " + e.message
    end try
    try
        if label = "array" then f = p["count"] else f = p["getChildCount"]
        print "PROBE|readIndex." + label + "|" + show(f)
    catch e
        print "PROBE|readIndex." + label + "|error " + e.number.toStr() + " " + e.message
    end try
end sub

sub aaRead(a as object, b as object)
    try
        f = a.count
        print "PROBE|read.aa|" + show(f)
    catch e
        print "PROBE|read.aa|error " + e.number.toStr() + " " + e.message
    end try
    try
        f = a["count"]
        print "PROBE|readIndex.aa|" + show(f)
    catch e
        print "PROBE|readIndex.aa|error " + e.number.toStr() + " " + e.message
    end try
    print "PROBE|call.aa|" + a.count().toStr() + "|" + b.count().toStr()
    shadow = { count: "mine" }
    print "PROBE|shadow.aa|" + show(shadow.count)
end sub

sub callLater(x as object, y as object)
    try
        px = x.push
        py = y.push
        px(10)
        py(20)
        py(21)
        print "PROBE|later.array|" + x.count().toStr() + "|" + y.count().toStr() + "|" + show(x.peek()) + "|" + show(y.peek())
    catch e
        print "PROBE|later.array|error " + e.number.toStr() + " " + e.message + "|" + x.count().toStr() + "|" + y.count().toStr()
    end try
end sub

sub callLaterNode(n1 as object, n2 as object)
    try
        c1 = n1.getChildCount
        c2 = n2.getChildCount
        r2 = c2()
        r1 = c1()
        print "PROBE|later.node|" + show(r1) + "|" + show(r2)
    catch e
        print "PROBE|later.node|error " + e.number.toStr() + " " + e.message
    end try
end sub

sub compare(label as string, p as object, q as object)
    try
        if label = "array"
            f1 = p.count
            f2 = p.count
            g = q.count
        else
            f1 = p.getChildCount
            f2 = p.getChildCount
            g = q.getChildCount
        end if
        print "PROBE|equal.same." + label + "|" + show(f1 = f2)
    catch e
        print "PROBE|equal.same." + label + "|error " + e.number.toStr() + " " + e.message
    end try
    try
        print "PROBE|equal.other." + label + "|" + show(f1 = g)
    catch e
        print "PROBE|equal.other." + label + "|error " + e.number.toStr() + " " + e.message
    end try
    try
        print "PROBE|toStr." + label + "|" + f1.toStr() + "|" + g.toStr()
    catch e
        print "PROBE|toStr." + label + "|error " + e.number.toStr() + " " + e.message
    end try
end sub

sub interfaces(x as object, a as object, n as object)
    print "PROBE|getInterface|" + show(getInterface(x, "ifArray")) + "|" + show(getInterface(a, "ifEnum")) + "|" + show(getInterface(n, "ifSGNodeField")) + "|" + show(getInterface(a, "ifArray"))
    print "PROBE|findMemberFunction|" + show(findMemberFunction(x, "push")) + "|" + show(findMemberFunction(a, "count")) + "|" + show(findMemberFunction(n, "findNode")) + "|" + show(findMemberFunction(x, "nope"))
    try
        print "PROBE|interfaceCall|" + x.ifArray.count().toStr() + "|" + a.ifAssociativeArray.count().toStr() + "|" + n.ifSGNodeChildren.getChildCount().toStr()
    catch e
        print "PROBE|interfaceCall|error " + e.number.toStr() + " " + e.message
    end try
    try
        print "PROBE|objFun|" + show(objFun(x, getInterface(x, "ifArray"), "count"))
    catch e
        print "PROBE|objFun|error " + e.number.toStr() + " " + e.message
    end try
    try
        i1 = getInterface(x, "ifArray")
        i2 = getInterface(x, "ifArray")
        print "PROBE|interfaceEqual|" + show(i1 = i2)
    catch e
        print "PROBE|interfaceEqual|error " + e.number.toStr() + " " + e.message
    end try
end sub

sub boxed()
    f1 = createObject("roFloat")
    f2 = createObject("roFloat")
    f1.setFloat(1.25)
    f2.setFloat(7.5)
    print "PROBE|boxed.float|" + f1.toStr() + "|" + f2.toStr()
    try
        g1 = f1.getFloat
        g2 = f2.getFloat
        print "PROBE|boxed.later|" + show(g1) + "|" + g2().toStr() + "|" + g1().toStr()
    catch e
        print "PROBE|boxed.later|error " + e.number.toStr() + " " + e.message
    end try
    s = "abc"
    try
        l = s.len
        print "PROBE|string.later|" + show(l) + "|" + l().toStr()
    catch e
        print "PROBE|string.later|error " + e.number.toStr() + " " + e.message
    end try
end sub
