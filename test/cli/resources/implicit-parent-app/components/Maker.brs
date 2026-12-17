sub init()
    n = CreateObject("roSGNode", "Probe")
    n.id = "n_init"
    m.initNode = n
    m.initDesc = descOf(n, m.top)
end sub

sub onTrig()
    n = CreateObject("roSGNode", "Probe")
    n.id = "n_obs"
    m.obsNode = n
    m.obsDesc = descOf(n, m.top)
end sub

function mk() as object
    n = CreateObject("roSGNode", "Probe")
    n.id = "n_cf"
    return n
end function

function mkContent() as object
    c = CreateObject("roSGNode", "ContentNode")
    c.id = "c_cf"
    return c
end function

function initInfo() as string
    return m.initDesc
end function

function obsInfo() as string
    return m.obsDesc
end function

sub clr()
    m.top.removeChildren(m.top.getChildren(-1, 0))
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
