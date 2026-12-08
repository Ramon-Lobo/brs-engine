sub Main()
    screen = CreateObject("roSGScreen")
    port = CreateObject("roMessagePort")
    screen.setMessagePort(port)
    m.global = screen.getGlobalNode()
    m.global.addFields({ finished: false })
    m.global.observeField("finished", port)
    scene = screen.CreateScene("OrderScene")
    screen.show()
    for i = 0 to 300
        msg = wait(20, port)
        if type(msg) = "roSGNodeEvent" and msg.getField() = "finished" then exit for
    end for
end sub
