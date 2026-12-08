sub Main()
    print "start"
    screen = CreateObject("roSGScreen")
    port = CreateObject("roMessagePort")
    screen.setMessagePort(port)
    scene = screen.CreateScene("OomScene")
    screen.show()
    for i = 0 to 300
        msg = wait(20, port)
    end for
    print "main finished"
end sub
