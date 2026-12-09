sub main()
    screen = CreateObject("roScreen", false, 320, 180)
    screen.SetAlphaEnable(true)
    for i = 0 to 39
        screen.Clear(&h000000FF)
        screen.DrawRect(i * 4, 10, 40, 40, &hFF0000FF)
        screen.Finish()
        sleep(50)
    end for
    print "drew"
end sub
