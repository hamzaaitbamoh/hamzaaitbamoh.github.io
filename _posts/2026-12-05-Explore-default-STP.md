---
title: "Spanning Tree, Part 1: What Default STP Actually Does to Your Network"
subtitle: "No tuning, no config: watching default STP pick a root, block ports and reconverge in a PNETLab lab"
date: 2026-12-05 00:00:00 +0000
tags: [networking, stp, cisco]
page_background: /img/posts/stp-1/bg-stp.jpg   # full-page fixed background
background_style: natural                      # keep the image's own colours
image: /img/posts/stp-1/bg-stp.jpg             # social preview
---

## Why I'm writing this series

A while back I got called in by a client with a problem that sounded simple at first: *"Every time we change something on the network, everything goes down."*

Not one VLAN, not one floor. Everything.

When I got there, the picture became clearer. They had Layer 2 stretched across a lot of switches, added over the years by different people, with redundant links plugged in "just in case." Add a switch, move a cable, change a port, and within seconds the whole infrastructure would choke. Broadcast storms everywhere, MAC tables flapping, CPUs on the switches pinned, users dropping off. Then, after a while, things would come back on their own, and nobody really knew why.

It took me longer than I'd like to admit to get to the bottom of it. Not because the fix was exotic, but because I had to go back and actually understand what Spanning Tree was doing on *their* network, not what I assumed it was doing. Who was the root bridge? (Spoiler: not the switch anyone expected.) Which links were blocking? What happened during a topology change? Why did a single cable move trigger a full reconvergence?

That's the thing about STP. Everybody "knows" it from the CCNA, and then it just runs in the background with its defaults and nobody looks at it again. Until it bites you. And when it bites you, it's at Layer 2, where there's no TTL to save you: a loop doesn't slowly degrade, it takes down everything in the broadcast domain.

So I decided to rebuild the whole thing in a lab and write it down as a series. This first part is the boring-but-necessary one: **no tuning, no config, just default STP**, and looking closely at what it decides on its own. You can't fix something if you don't know what it's doing in the first place.

---

## A quick refresher (the short version)

Ethernet has no loop protection built in. If you connect two switches with two cables, a broadcast frame goes out one link, comes back on the other, gets flooded again, and loops forever. Multiply that by every broadcast and you've got a storm.

Spanning Tree (802.1D) fixes this by logically blocking some ports so that only **one active path** exists between any two points, while keeping the redundant links ready in case something fails.

The process boils down to a few steps:

1. **Elect a root bridge.** Every switch has a Bridge ID = *priority + MAC address*. The lowest Bridge ID wins.
2. **Each non-root switch picks a root port.** The port with the lowest total cost to reach the root.
3. **Each segment picks a designated port.** The switch with the best path to the root on that link forwards; the other side doesn't.
4. **Everything else becomes alternate / blocking.**

When there's a tie, STP walks down this list until something breaks the tie:

| Order | Tiebreaker |
|---|---|
| 1 | Lowest root path cost |
| 2 | Lowest sender Bridge ID |
| 3 | Lowest sender port priority |
| 4 | Lowest sender port number |

Keep that table in mind, we'll use it a lot.

Default timers in classic STP: **Hello 2s, Max Age 20s, Forward Delay 15s**. Default cost for a 1 Gbps link: **4**.

---

## The lab

Here's the topology I built in PNETLab:

![Lab topology](/img/posts/stp-1/topology.png)

- **DSW1 and DSW2**: distribution switches, connected to each other with two links (Gi0/0 and Gi0/1).
- **ASW1, ASW2, ASW3**: access switches, each one dual-homed toward the distribution layer, plus a couple of extra links between them (ASW1 has two links to DSW1, and there's an ASW1–ASW2 link too).
- PCs hanging off the access switches, all in VLAN 1.

Lots of redundancy, lots of potential loops. Pretty close to what I saw at the client, honestly.

I didn't configure anything related to STP. Everything is default. Every switch has the same priority, so the election is going to come down to MAC addresses.

Here are the MACs:

| Switch | Priority | MAC address |
|---|---|---|
| DSW1 | 32769 | 5068.2900.2d00 |
| DSW2 | 32769 | 50f4.5c00.2e00 |
| **ASW1** | 32769 | **502c.9500.2f00** |
| ASW2 | 32769 | 50c6.3c00.3000 |
| ASW3 | 32769 | 50d8.1b00.3100 |

### Wait, why 32769 and not 32768?

Because Cisco runs PVST+ (one STP instance per VLAN), and the VLAN ID is baked into the priority field. This is called the **extended system ID**. The priority you see is `32768 + VLAN ID`, so for VLAN 1 you get 32769.

![show spanning-tree bridge on DSW2](/img/posts/stp-1/stp_mac_bridge.png)

You can see it clearly here: `32769 (32768, 1)`. Base priority 32768, sys-id-ext 1.

---

## Predicting the result before looking

Before typing a single `show` command, I tried to work out on paper what STP would do. It's a good habit: if your prediction doesn't match reality, that's where you learn something.

### Step 1: Root bridge

All priorities are equal, so lowest MAC wins. Comparing them:

`502c...` < `5068...` < `50c6...` < `50d8...` < `50f4...`

**ASW1 is the root bridge.** An access switch. Not DSW1, not DSW2, but a switch at the edge of the network that has PCs plugged into it.

This is exactly the kind of thing that happens in real networks. Nobody chose it. It just happens to have the lowest MAC, which often means it's the oldest box in the rack. Remember this, it's the root (pun intended) of a lot of the weird behavior I saw at the client.

### Step 2: Root ports

Every link is 1 Gbps, so cost 4 per hop.

| Switch | Candidates | Cost to root | Winner | Why |
|---|---|---|---|---|
| DSW1 | Gi0/2, Gi0/3 (both to ASW1) | 4 / 4 | **Gi0/2** | Same cost, same sender BID (ASW1), so sender port ID decides: ASW1 Gi0/0 (128.1) beats ASW1 Gi0/1 (128.2) |
| DSW2 | Gi0/2 (direct to ASW1) | 4 | **Gi0/2** | Direct link, nothing beats it |
| ASW2 | Gi0/3 (direct to ASW1) | 4 | **Gi0/3** | Direct link |
| ASW3 | Gi0/0 (via DSW1), Gi0/1 (via DSW2) | 8 / 8 | **Gi0/0** | Same cost, so sender BID decides: DSW1 (5068...) is lower than DSW2 (50f4...) |

The DSW1 case is a nice detail. People often think the tiebreak is the *local* port number. It's not, it's the port ID **of the neighbor sending the BPDU**. Here it lands on the same answer either way, but it won't always.

### Step 3: Designated and blocked ports

For every link that isn't a root port on both sides, one side has to be designated and the other blocks:

| Link | Advertised costs | Designated side | Blocked side |
|---|---|---|---|
| DSW1 Gi0/0 – DSW2 Gi0/0 | 4 vs 4 | DSW1 (lower BID) | **DSW2 Gi0/0** |
| DSW1 Gi0/1 – DSW2 Gi0/1 | 4 vs 4 | DSW1 (lower BID) | **DSW2 Gi0/1** |
| DSW1 Gi0/3 – ASW1 Gi0/1 | root's port | ASW1 | **DSW1 Gi0/3** |
| DSW1 Gi1/0 – ASW2 Gi0/0 | 4 vs 4 | DSW1 (5068 < 50c6) | **ASW2 Gi0/0** |
| DSW2 Gi0/3 – ASW2 Gi0/1 | 4 vs 4 | ASW2 (50c6 < 50f4) | **DSW2 Gi0/3** |
| DSW2 Gi1/0 – ASW3 Gi0/1 | 4 vs 8 | DSW2 | **ASW3 Gi0/1** |

So six blocked ports. Quick sanity check: we have 5 switches and 10 inter-switch links. A tree with 5 nodes needs exactly 4 links, so 10 - 4 = 6 links have to be blocked. The math checks out.

Here's what I expected, drawn on the topology. Green dots are forwarding, red dots are blocking, and the yellow paths are the active tree with ASW1 as the root:

![Expected STP topology](/img/posts/stp-1/topology_with_expected.png)

Look at it for a second. **Both links between DSW1 and DSW2 are blocked.** The two distribution switches, which should be the backbone of the network, can't talk to each other directly. Any traffic between them goes *down* to ASW1 and back up. That's what "default" gets you.

---

## Checking against reality

Now let's see if the switches agree.

### ASW1 (the root)

![ASW1 show spanning-tree vlan 1](/img/posts/stp-1/asw1_show_spa_vlan_1.png)

`This bridge is the root`. Every port is Designated / Forwarding, which is always the case on the root bridge. No root port, because it *is* the root.

### DSW1

![DSW1 show spanning-tree vlan 1](/img/posts/stp-1/dsw1_show_spa_vlan_1.png)

- Root port: **Gi0/2**, cost 4. ✅
- **Gi0/3** Alternate / Blocking, the second link to ASW1. ✅
- Gi0/0, Gi0/1 (toward DSW2), Gi1/0 (ASW2), Gi1/1 (ASW3): Designated. ✅

### DSW2

![DSW2 show spanning-tree vlan 1](/img/posts/stp-1/dsw2_show_spa_vlan_1.png)

- Root port: **Gi0/2**, cost 4. ✅
- **Gi0/0, Gi0/1** blocked (both links to DSW1). ✅
- **Gi0/3** blocked (link to ASW2). ✅
- Gi1/0 toward ASW3: Designated. ✅

DSW2 is the one that loses everywhere. Highest MAC in the lab, so every tie goes against it. Three of its uplinks are doing nothing.

### ASW2

![ASW2 show spanning-tree vlan 1](/img/posts/stp-1/asw2_show_spa_vlan_1.png)

- Root port: **Gi0/3**, the direct link to ASW1. ✅
- **Gi0/0** (to DSW1) blocked. ✅
- Gi0/1 (to DSW2) Designated, because ASW2 beats DSW2 on BID. ✅

That last one is a bit funny: an access switch being designated over a distribution switch on their shared link. Again, nobody decided that, the MAC addresses did.

### ASW3

![ASW3 show spanning-tree vlan 1](/img/posts/stp-1/asw3_show_spa_vlan_1.png)

- Root port: **Gi0/0** toward DSW1, root cost 8. ✅
- **Gi0/1** toward DSW2 Alternate / Blocking. ✅

Everything matches the prediction. Good. Now let's break something.

---

## Breaking a link and watching STP react

Let's follow some real traffic. PC1 sits on ASW1, PC5 sits on ASW3 (192.168.10.15). With the current tree, the path is:

**PC1 → ASW1 → DSW1 → ASW3 → PC5**

![Ping from PC1 to PC5 before the failure](/img/posts/stp-1/ping_pc1_to_pc5_before.png)

Works fine.

Now I'm going to shut down ASW3's root port (Gi0/0, the link toward DSW1) and watch what happens with debugging on:

```
ASW3(config)# do debug spanning-tree events
ASW3(config)# interface g0/0
ASW3(config-if)# shutdown
```

![STP debug after shutting Gi0/0](/img/posts/stp-1/debug_stp_after_shutdown.png)

Let's read this line by line, because this is where it gets interesting:

```
21:51:42.302: STP: VLAN0001 new root port Gi0/1, cost 8
21:51:42.303: STP: VLAN0001 Gi0/1 -> listening
21:51:42.303: STP[1]: Generating TC trap for port GigabitEthernet0/0
21:51:44.306: STP: VLAN0001 sent Topology Change Notice on Gi0/1
21:51:57.303: STP: VLAN0001 Gi0/1 -> learning
```

1. **The switch reacts instantly.** Gi0/0 went down, so ASW3 immediately picks Gi0/1 (the alternate port, via DSW2) as its new root port. Because the failure is on a *directly connected* link, it doesn't have to wait 20 seconds of Max Age for BPDUs to expire. It knows right away.
2. **But Gi0/1 doesn't forward right away.** It goes to **listening**.
3. **It sends a Topology Change Notification** up toward the root, so the rest of the network knows something changed.
4. **15 seconds later** (42.303 → 57.303), it moves to **learning**. That's the Forward Delay.
5. And another 15 seconds after that, it'll move to **forwarding**.

So even in the *best* case, a directly connected failure, with an alternate path already known, PC5 is cut off for about **30 seconds**. If the failure had been indirect (say, a link breaking somewhere upstream), you'd add 20 seconds of Max Age on top, so up to **50 seconds**.

In 2026, 30 to 50 seconds of outage for one cable is a very long time. Now picture the client's network, where every change was triggering this kind of reconvergence across a big, flat L2 domain with a badly placed root. You start to understand why "everything goes down" every time someone touches something.

### After convergence

![ASW3 port states after the shutdown](/img/posts/stp-1/asw3_ports_after_shutdown.png)

- Root port is now **Gi0/1**, still cost 8 (4 + 4 through DSW2).
- Gi0/0 is gone from the list, since it's admin down.

And look at this detail: **Aging Time 15 sec**. Before the failure, it was 300 seconds. When a topology change happens, switches shorten their MAC address aging time to the Forward Delay value (15s) for a while, so stale MAC entries pointing to the old path get flushed quickly. It's STP's way of saying "the paths changed, don't trust what you learned before." After things settle down, it goes back to 300.

This is also something I saw at the client: constant topology changes mean constantly flushed MAC tables, which means a lot more unknown-unicast flooding. On a big L2 domain, that alone hurts.

The new path for PC1 to PC5 is:

**PC1 → ASW1 → DSW2 → ASW3 → PC5**

![Traffic path after the failure](/img/posts/stp-1/traffic_path_after_failure.png)

![Ping from PC1 to PC5 after the failure](/img/posts/stp-1/ping_pc1_to_pc5_after.png)

Reachability is back, through DSW2 this time.

---

## What I take away from all this

Default STP *works*. It found a loop-free tree, it blocked the right ports according to its rules, and it recovered when I broke a link. No issue there.

The problem is that the rules don't know anything about your design:

- **The root bridge was an access switch**, chosen purely because of its MAC address. In a real network that's usually the oldest switch, sometimes a small switch under a desk.
- **The link between the two distribution switches was completely blocked**, so traffic takes a detour through the access layer.
- **DSW2 is mostly idle**: three of its uplinks are blocking just because it has the highest MAC.
- **Convergence takes 30 to 50 seconds**, and every topology change flushes MAC tables across the domain.

None of this is a bug. It's what happens when you let STP decide everything by itself. And that's basically what I found at the client: nobody had ever told STP what the network was supposed to look like, so it made its own choices, and every change made it start over.

## Next up

In Part 2, I'll start taking control: moving the root bridge where it belongs (on the distribution layer), setting a secondary root, and looking at how that changes the tree and the traffic paths in this same lab. After that, we'll get into PortFast, BPDU Guard, Root Guard, and eventually Rapid PVST+ to get rid of those 30-second outages.

If you've ever had a network that "goes down every time we touch it," stick around. There's a good chance STP is part of the story.
