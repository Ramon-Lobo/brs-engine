sub Main()
    print "=== Task Write Latency ==="
    screen = CreateObject("roSGScreen")
    port = CreateObject("roMessagePort")
    screen.setMessagePort(port)
    m.global = screen.getGlobalNode()
    m.global.addFields({ finished: false })
    m.global.observeField("finished", port)
    scene = screen.CreateScene("WriteScene")
    screen.show()
    ' Bounded so a regression fails the test's line check instead of hanging the runner.
    for i = 0 to 2000
        msg = wait(20, port)
        if type(msg) = "roSGNodeEvent" and msg.getField() = "finished" then exit for
    end for
    print "=== Task Write Latency Complete ==="
end sub
