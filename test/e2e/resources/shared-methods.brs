sub main()
    ' two instances of the same class: each call reaches its own object
    a = { one: 1 }
    b = { one: 1, two: 2, three: 3 }
    print a.count(); b.count()
    print a.keys().count(); b.keys().count()
    x = [1]
    y = [1, 2, 3]
    x.push(9)
    print x.count(); y.count(); x.peek(); y.peek()

    ' a method read once and called later still belongs to the object it was read from
    pushX = x.push
    pushY = y.push
    countB = b["count"]
    pushX(10)
    pushY(20)
    pushY(21)
    print x.count(); y.count(); x.peek(); y.peek()
    print type(pushX); type(countB)
    print (pushX = pushY)
    samePush = x.push
    print type(samePush); (pushX = samePush)

    ' calls nested in arguments keep their own receivers
    print y.count() + x.count(); a.doesExist(b.keys()[0]); b.doesExist(a.keys()[0])
    x.append(y)
    print x.count(); y.count()

    ' a stored element shadows the method for that one instance only
    shadow = { count: "mine" }
    print shadow.count; a.count()

    ' boxed values
    f = 1.5
    g = 2.5
    print f.toStr(); g.toStr(); (3).toStr(); true.toStr()
    fObj = createObject("roFloat")
    gObj = createObject("roFloat")
    fObj.setFloat(1.25)
    gObj.setFloat(7.5)
    print fObj.getFloat(); gObj.getFloat()
    i1 = createObject("roInt")
    i2 = createObject("roInt")
    i1.setInt(4)
    print i1.getInt(); i2.getInt(); i1.toStr("%03d")
    s1 = createObject("roString")
    s2 = createObject("roString")
    s1.setString("hello")
    s2.appendString("xy", 2)
    print s1.len(); s2.len(); s1.left(2); s2.getString()

    ' interfaces
    print getInterface(a, "ifAssociativeArray"); getInterface(a, "ifEnum"); getInterface(a, "ifArray")
    print findMemberFunction(a, "count"); findMemberFunction(x, "push"); findMemberFunction(x, "nope")
    print a.ifAssociativeArray.count(); b.ifAssociativeArray.count(); x.ifArray.count(); y.ifEnum.isEmpty()
    print objFun(b, getInterface(b, "ifAssociativeArray"), "count"); objFun(y, getInterface(y, "ifArray"), "count")

    ' enumeration is per instance
    l1 = createObject("roList")
    l2 = createObject("roList")
    l1.addTail("a")
    l1.addTail("b")
    l2.addTail("z")
    print l1.count(); l2.count(); l1.getHead(); l2.getHead()
    a.reset()
    b.reset()
    print a.next(); b.next(); b.next(); a.isNext(); b.isNext()
    ba = createObject("roByteArray")
    bb = createObject("roByteArray")
    ba.fromHexString("0102")
    print ba.count(); bb.count(); ba.getEntry(1); ba.isEmpty(); bb.isEmpty()

    ' errors keep naming the right member
    try
        a.nope()
    catch e
        print e.message
    end try
    try
        x.push()
    catch e
        print e.message
    end try
end sub
