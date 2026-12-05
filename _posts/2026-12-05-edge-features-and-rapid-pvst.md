---
title: "Spanning Tree, Part 4: Edge Features and Rapid PVST+"
subtitle: "PortFast, BPDU Guard, UplinkFast, then Rapid PVST+: from 30-second outages to a single lost ping"
date: 2026-12-05 19:00:00 +0000
tags: [networking, stp, cisco]
section: networking
series: stp
background: "/img/posts/stp-1/bg-stp.jpg"
cover_position: "center 15%"
---

## Where we are

So far in this series:

- **[Part 1]({% post_url 2026-12-05-Explore-default-STP %})**: default STP picked an access switch as root and blocked the links between the distribution switches.
- **[Part 2]({% post_url 2026-12-05-Taking-control-of-the-root-bridge %})**: we put the roots on DSW1 and DSW2, with a secondary for each, and split VLANs between them.
- **[Part 3]({% post_url 2026-12-05-path-tuning-cost-and-port-priority %})**: we bent the paths with cost and port priority.

The tree now looks the way we want. But two problems we saw along the way are still there, and they're the ones that made the client's network feel so fragile:

1. **Everything is slow.** Every port, even a port with a single PC on it, goes through listening and learning before forwarding. That's 30 seconds. A failure on an uplink is 30 to 50 seconds.
2. **Everything triggers topology changes.** Every time a port goes up or down, STP sends a Topology Change Notification, and every switch in the VLAN shortens its MAC aging time to 15 seconds.

This part fixes both. First on the edge (the ports where PCs plug in), then on the uplinks, and finally by changing the protocol itself to Rapid PVST+.

---

## Part A: The edge

### The problem: a PC port behaves like a switch port

Here's what happens on ASW1 Gi1/0 (PC1's port) with default settings, when I shut it and bring it back up:

![Shut/no shut on an edge port without PortFast](/img/posts/stp-4/sh_no_sh_edge_port_slow.png)

Let's read the timeline:

```
07:25:35.299  sent Topology Change Notice on Gi0/0      <- port went down
07:25:40.309  Gi1/0 -> listening                        <- port comes back
07:25:55.340  Gi1/0 -> learning                         <- +15 seconds
07:26:10.399  Generating TC trap for port Gi1/0
07:26:10.409  sent Topology Change Notice on Gi0/0      <- another one
07:26:10.413  Gi1/0 -> forwarding                       <- +30 seconds total
```

Two problems:

1. **PC1 waits 30 seconds** before it can send a single frame. In real life that's enough for a DHCP request to time out, for a PXE boot to fail, or for a user to call the helpdesk saying "the network doesn't work."
2. **Two Topology Change Notifications**: one when the port went down, one when it started forwarding. For a PC. Each TCN goes up to the root, and the root tells every switch in the VLAN to flush its MAC entries faster.

Now imagine 300 users arriving at 8 AM and turning on their PCs. Or a building where PCs reboot, go to sleep and wake up all day long. Every one of those events is a topology change for the whole VLAN, and every switch keeps flushing its MAC table and flooding unknown unicast traffic. That was a big part of the "constant noise" I saw at the client.

STP doesn't know that Gi1/0 has a PC on it. As far as it's concerned, a switch could be on the other side, so it plays it safe. We need to tell it.

### PortFast

PortFast tells the switch: "this port is an edge port, there's only an end device behind it, skip listening and learning."

```
ASW1(config)# interface g1/0
ASW1(config-if)# spanning-tree portfast edge
ASW1(config)# interface g1/1
ASW1(config-if)# spanning-tree portfast edge
```

![PortFast on the PC ports](/img/posts/stp-4/portfast_in_all_edge_ports.png)

IOS is not shy about warning you: PortFast should only go on ports connected to a single host. If you put it on a port with a switch behind it, the port goes straight to forwarding without checking for loops, and you can get a temporary loop. Keep that warning in mind, we'll come back to it in a minute.

The second message ("will only have effect when the interface is in a non-trunking mode") is just a reminder that the plain `portfast edge` command doesn't apply to trunks. These are access ports, so it's fine.

Same test as before:

![Shut/no shut on an edge port with PortFast](/img/posts/stp-4/sh_no_sh_edge_port_fast.png)

```
07:31:33.354  STP: VLAN0010 Gi1/0 -> jump to forwarding from blocking
```

Straight to forwarding, before the link is even reported as up. And look at what's **not** there: no Topology Change Notification. Edge ports don't generate TCNs when they go up or down, because a PC coming or going doesn't change the shape of the tree. That alone takes a huge amount of noise out of the network.

If you have a lot of access ports, you don't have to do this port by port. `spanning-tree portfast edge default` in global config enables PortFast on every access port of the switch.

### BPDU Guard: protecting PortFast from itself

Now back to that warning. PortFast assumes there's a PC behind the port. What if someone plugs in a switch? Someone brings a small unmanaged switch from home to get more ports at their desk, or a cable gets connected back into the wall by mistake. With PortFast, that port goes to forwarding immediately, and you can get a loop before STP has time to react.

BPDU Guard is the safety net. A PC never sends BPDUs. So if a BPDU shows up on an edge port, something is wrong, and the switch shuts the port down.

```
ASW1(config)# interface range g1/0, g1/1
ASW1(config-if-range)# spanning-tree bpduguard enable
```

![BPDU Guard on the PC ports](/img/posts/stp-4/stp_bpduguard.png)

PortFast and BPDU Guard should basically always go together on user ports. PortFast for speed, BPDU Guard for safety. Globally, `spanning-tree portfast edge bpduguard default` enables BPDU Guard on every port that has PortFast.

### Simulating a switch on an edge port

To see BPDU Guard in action, I needed a port that receives BPDUs. So I took ASW2 Gi0/3, the link toward ASW1, and pretended it was an edge port:

```
ASW2(config)# interface g0/3
ASW2(config-if)# spanning-tree portfast
ASW2(config-if)# spanning-tree bpduguard enable
```

![BPDU Guard err-disables the port](/img/posts/stp-4/simulate_a_switch_plugged_into_an_edge_port_err-disa.png)

```
%SPANTREE-2-BLOCK_BPDUGUARD: Received BPDU on port Gi0/3 with BPDU Guard enabled. Disabling port.
%PM-4-ERR_DISABLE: bpduguard error detected on Gi0/3, putting Gi0/3 in err-disable state
```

Almost instant. ASW1 sends a BPDU, ASW2 sees it on a port that shouldn't receive any, and puts the port in **err-disabled** state. The port is down, no loop possible.

Err-disabled is not something that goes away on its own by default. To bring the port back, you either:

- fix the cause (unplug the switch) and do `shutdown` / `no shutdown` on the port, or
- configure automatic recovery:

```
errdisable recovery cause bpduguard
errdisable recovery interval 300
```

With automatic recovery, the switch tries the port again after 5 minutes. If the rogue switch is still there, it gets err-disabled again. Some people like it, some prefer a manual reset so someone actually goes and looks at what was plugged in. At the client, I'd have liked a few of those err-disabled logs: they would have pointed straight at where the problems came from.

(After the test, I removed PortFast and BPDU Guard from ASW2 Gi0/3 and brought the link back up. It's a real switch-to-switch link, it should never have either.)

### A word on Root Guard

BPDU Guard protects ports where *nothing* should send BPDUs. **Root Guard** is for ports where BPDUs are fine, but a better root is not: typically the distribution switch ports facing the access layer. If a BPDU claiming a better root shows up on such a port, the port goes into a "root-inconsistent" state instead of letting the root move. After all the work in Part 2 to put the roots on DSW1 and DSW2, that's the feature that keeps them there. I'll lab it properly in a later part.

---

## Part B: The uplinks

### UplinkFast (the old way)

Edge ports are fixed. Now, what about the failure we tested in Part 1, ASW3 losing its root port? With classic STP, that cost us 30 seconds.

Before Rapid STP existed, Cisco had a proprietary fix for exactly this case: **UplinkFast**. It's meant for access switches that have one root port and at least one alternate (blocked) uplink. If the root port fails, the alternate port goes to forwarding immediately, without listening and learning.

```
ASW3(config)# spanning-tree uplinkfast
```

![UplinkFast on ASW3](/img/posts/stp-4/uplinkfast.png)

The first thing it does is interesting. Look at the log right after the command:

```
setting bridge id (which=1) prio 49153 prio cfg 49152 sysid 1 ...
setting bridge id (which=1) prio 49162 prio cfg 49152 sysid 10 ...
```

UplinkFast raises the switch's priority to **49152** in every VLAN, and adds **3000** to the cost of all its ports. That's on purpose: an access switch with UplinkFast should never become root, and never be used as a transit path by other switches. You can see it in the cost: the new root path cost is **3008** (4 + 3000 for the local port, plus 4 from DSW2).

Then I shut Gi0/0, the root port:

```
07:45:25.100  STP: VLAN0001 new root port Gi0/1, cost 3008
07:45:25.101  %SPANTREE_FAST-7-PORT_FWD_UPLINK: VLAN0001 GigabitEthernet0/1 moved to Forwarding (UplinkFast).
```

Gi0/1 goes to forwarding **one millisecond** later. Same for VLANs 10, 20 and 99. (VLANs 30 and 40 aren't in the log because Gi0/1 toward DSW2 was already their root port, nothing to change.)

Compare that to Part 1: listening, 15 seconds, learning, 15 seconds, forwarding.

UplinkFast does the job, but it has limits. It only covers a direct failure on an access switch's own uplink. For indirect failures (a link breaking somewhere else in the tree), Cisco had another feature, BackboneFast, to skip the 20 seconds of Max Age. Two separate features, both proprietary, each covering one case. That's the patchwork Rapid STP was designed to replace.

---

## Part C: Rapid PVST+

### What changes with RSTP

Rapid STP (802.1w) keeps the same basic logic as classic STP: same root election, same root port and designated port rules, same costs. If you understood Parts 1 to 3, you already understand most of RSTP. What changes is **how fast it gets there**:

| | Classic STP (802.1D) | Rapid STP (802.1w) |
|---|---|---|
| Port states | Blocking, Listening, Learning, Forwarding | Discarding, Learning, Forwarding |
| Port roles | Root, Designated, Blocked | Root, Designated, **Alternate**, **Backup** |
| How a port goes to forwarding | Waits for timers (30s) | Handshake with the neighbor (proposal / agreement) |
| Losing the root port | Wait, then listening + learning | Alternate port takes over immediately |
| Detecting an indirect failure | Max Age, 20 seconds | 3 missed hellos, about 6 seconds |
| Topology changes | Sent up to the root, then flooded down | Every switch propagates them directly, flushes immediately |
| Edge ports | PortFast (Cisco feature) | Built into the standard |

The big idea: classic STP is **timer-based**. It waits long enough to be sure there's no loop. RSTP is **negotiation-based**: on a point-to-point link, two switches agree with each other on who forwards, and that takes milliseconds. Basically, UplinkFast and BackboneFast are built in, and work everywhere instead of in one specific case.

Rapid PVST+ is Cisco's version: RSTP, one instance per VLAN, just like PVST+. All the priorities, costs and port priorities we configured in the previous parts stay exactly the same.

### Enabling it

One command, on every switch:

```
DSW2(config)# spanning-tree mode rapid-pvst
```

![Changing all switches to Rapid PVST+](/img/posts/stp-4/change_to_all_switches_rstp.png)

Do it on **all** switches. RSTP is backward compatible: if a port hears classic 802.1D BPDUs from a neighbor, it falls back to classic STP on that port, with the old timers. One forgotten switch and you're back to 30 seconds on part of the network.

UplinkFast becomes pointless at this point, since RSTP does the same thing natively. It's inactive in Rapid PVST+ mode, and it's cleaner to just remove it from the config.

### Same failure, new protocol

Same test as in Part 1, same test as with UplinkFast: shut ASW3 Gi0/0.

![Shutting ASW3 Gi0/0 with Rapid PVST+](/img/posts/stp-4/sh_g0.0_asw3_rstp.png)

```
07:51:15.427  RSTP(1): updt roles, root port Gi0/0 going down
07:51:15.428  RSTP(1): Gi0/1 is now root port
07:51:15.429  RSTP(1): syncing port Gi0/2
...
07:51:15.432  RSTP(10): Gi0/1 is now root port
07:51:15.433  RSTP(20): Gi0/1 is now root port
07:51:15.434  RSTP(99): updt roles, root port Gi0/0 going down
```

The whole thing, across four VLANs, happens in about **7 milliseconds**. Gi0/1 was already known as the Alternate port, the best backup path to the root, so the moment Gi0/0 goes down, it's promoted.

The "syncing port" lines are part of the RSTP handshake. When a switch gets a new root port, it briefly puts its other non-edge designated ports in sync (discarding) until downstream switches agree with the new information. That's how RSTP avoids loops without waiting for timers. Notice that it's the non-edge ports that get synced, which is one more reason to mark every host port as edge: edge ports are never part of this process.

And from a user's point of view, here's a continuous ping from PC1 to PC5 while I shut the port:

![Ping from PC1 to PC5 during the failure](/img/posts/stp-4/ping_pc1_to_pc5_meanwhile_the_sh_g0.0_asw3.png)

**One timeout.** That's it. In Part 1, the same failure meant around 30 seconds without connectivity, about 15 lost pings in a row.

---

## Before and after

| Event | Classic PVST+ | With PortFast / UplinkFast | Rapid PVST+ |
|---|---|---|---|
| PC port comes up | 30 s + 2 TCNs | Immediate, no TCN | Immediate (edge port), no TC |
| Access switch loses its root port | ~30 s | ~1 ms (UplinkFast) | A few ms |
| Indirect failure | Up to 50 s | BackboneFast needed | ~6 s detection at most, then fast |
| Switch plugged into a user port | Possible loop | err-disabled (BPDU Guard) | err-disabled (BPDU Guard) |

---

## What I take away from this part

- **Mark every host port as edge (PortFast).** It's not just about speed: edge ports don't generate topology changes, which means less MAC flushing and less flooding across the whole VLAN.
- **Never use PortFast without BPDU Guard.** PortFast trusts the port, BPDU Guard checks that the trust is deserved.
- **UplinkFast and BackboneFast are history.** Good to know because you'll still see them in old configs, but RSTP does their job better.
- **Run Rapid PVST+ on every switch.** One switch left in classic mode drags its links back to 30-second convergence.
- **RSTP doesn't change the tree, it changes the speed.** Everything from Parts 1 to 3 (root placement, costs, priorities) still applies.

Looking back at the client: if I had to pick the three things that matter most in a network like theirs, it would be these. Put the root where it belongs. Mark every user port as edge with BPDU Guard. Run Rapid PVST+ everywhere. None of them is complicated, but together they're the difference between a network that falls over every time someone touches it and one that barely notices.

## Next up

Remember those parallel links between DSW1 and DSW2, and between DSW1 and ASW1? Even with everything tuned, STP still blocks one of each pair, so half the bandwidth sits there doing nothing. In the next part, we'll look at **EtherChannel and STP**: bundling those links so STP sees a single logical link, both cables carry traffic, and losing one of them doesn't trigger a topology change at all.
