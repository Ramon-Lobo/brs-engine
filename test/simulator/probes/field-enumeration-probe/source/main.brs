' Field Enumeration Probe: in what order a node lists its fields (getFields, keys, items, for each,
' print), and whether reading, writing, observing or adding fields changes that order or the count.
' Output: PROBE|<case>|<values...>
sub main()
    ' Gives time to reconnect to the debug console, which drops its clients when an app launches.
    sleep(5000)
    print "PROBE|start"
    port = createObject("roMessagePort")
    screen = createObject("roSGScreen")
    screen.setMessagePort(port)
    scene = screen.createScene("ProbeScene")
    screen.show()

    for each kind in ["Node", "Group", "Rectangle", "ProbeItem"]
        n = createObject("roSGNode", kind)
        dump(kind + ".fresh", n)
        ' touch fields in an order unlike the declaration order
        x = n.focusable
        n.id = "touched"
        if kind <> "Node"
            n.opacity = 0.5
            x = n.visible
            n.translation = [1, 2]
        end if
        if kind = "ProbeItem"
            n.middle = true
            x = n.zeta
        end if
        n.observeField("id", port)
        dump(kind + ".touched", n)
        n.addFields({ zzlast: 1, aafirst: 2 })
        n.addField("mmid", "string", false)
        dump(kind + ".added", n)
        n.removeField("aafirst")
        dump(kind + ".removed", n)
    end for

    ' print of a node: the order of the lines
    g = createObject("roSGNode", "Rectangle")
    g.opacity = 0.25
    g.addFields({ extra: 1 })
    print "PROBE|print.begin"
    print g
    print "PROBE|print.end"

    ' a ContentNode lists only the fields that were set or read
    c = createObject("roSGNode", "ContentNode")
    dump("content.fresh", c)
    c.title = "t"
    x = c.description
    c.addFields({ custom: 1 })
    dump("content.touched", c)
    print "PROBE|done"
end sub

function joined(list as object) as string
    line = type(list) + ":"
    for each k in list
        line = line + k + ","
    end for
    return line
end function

sub dump(label as string, n as object)
    print "PROBE|" + label + ".count|" + n.count().toStr() + "|" + n.keys().count().toStr() + "|" + n.getFields().count().toStr()
    print "PROBE|" + label + ".keys|" + joined(n.keys())
    print "PROBE|" + label + ".getFields.keys|" + joined(n.getFields().keys())
    line = ""
    for each k in n.getFields()
        line = line + k + ","
    end for
    print "PROBE|" + label + ".getFields.forEach|" + line
    line = ""
    for each item in n.items()
        line = line + item.key + ","
    end for
    print "PROBE|" + label + ".items|" + line
    types = n.getFieldTypes()
    print "PROBE|" + label + ".types|" + types.count().toStr() + "|" + joined(types.keys())
end sub
