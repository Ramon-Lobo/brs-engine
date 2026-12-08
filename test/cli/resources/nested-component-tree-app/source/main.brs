sub Main()
    print "=== Nested Component Tree ==="
    screen = CreateObject("roSGScreen")
    port = CreateObject("roMessagePort")
    screen.setMessagePort(port)
    scene = screen.CreateScene("MainScene")
    screen.show()
    for i = 0 to 30
        msg = wait(20, port)
    end for
    print "=== Nested Component Tree Complete ==="
end sub
