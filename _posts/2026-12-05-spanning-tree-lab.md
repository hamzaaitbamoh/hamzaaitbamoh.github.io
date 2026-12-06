---
title: "Spanning Tree in the Lab: From Default STP to Rapid PVST+"
subtitle: "Root election, root placement, path tuning, edge protection and Rapid PVST+, rebuilt and broken in a PNETLab lab"
date: 2026-12-05 00:00:00 +0000
tags: [networking, stp, cisco]
background: "/img/posts/stp-1/bg-stp.jpg"
cover_position: "center 32%"
redirect_from:
  - /2026/12/05/Explore-default-STP.html
  - /2026/12/05/Taking-control-of-the-root-bridge.html
  - /2026/12/05/path-tuning-cost-and-port-priority.html
  - /2026/12/05/edge-features-and-rapid-pvst.html
---

## Why I'm writing this

A while back I got called in by a client with a problem that sounded simple at first: *"Every time we change something on the network, everything goes down."*

Not one VLAN, not one floor. Everything.

When I got there, the picture became clearer. They had Layer 2 stretched across a lot of switches, added over the years by different people, with redundant links plugged in "just in case." Add a switch, move a cable, change a port, and within seconds the whole infrastructure would choke. Broadcast storms everywhere, MAC tables flapping, CPUs on the switches pinned, users dropping off. Then, after a while, things would come back on their own, and nobody really knew why.

It took me longer than I'd like to admit to get to the bottom of it. Not because the fix was exotic, but because I had to go back and actually understand what Spanning Tree was doing on *their* network, not what I assumed it was doing. Who was the root bridge? (Spoiler: not the switch anyone expected.) Which links were blocking? What happened during a topology change? Why did a single cable move trigger a full reconvergence?

That's the thing about STP. Everybody "knows" it from the CCNA, and then it just runs in the background with its defaults and nobody looks at it again. Until it bites you. And when it bites you, it's at Layer 2, where there's no TTL to save you: a loop doesn't slowly degrade, it takes down everything in the broadcast domain.

So I decided to rebuild the whole thing in a lab and write it down, step by step, from "STP with its defaults" to a network that barely notices a failure.

The write-up is split into four parts:

1. [What Default STP Actually Does to Your Network](#part-1)
2. [Taking Control of the Root Bridge](#part-2)
3. [Path Tuning with Cost and Port-Priority](#part-3)
4. [Edge Features and Rapid PVST+](#part-4)

---

## Part 1: What Default STP Actually Does to Your Network {#part-1}

No tuning, no config, **just default STP**, and looking closely at what it decides on its own. You can't fix something if you don't know what it's doing in the first place.

### A quick refresher (the short version)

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

### The lab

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

#### Wait, why 32769 and not 32768?

Because Cisco runs PVST+ (one STP instance per VLAN), and the VLAN ID is baked into the priority field. This is called the **extended system ID**. The priority you see is `32768 + VLAN ID`, so for VLAN 1 you get 32769.

![show spanning-tree bridge on DSW2](/img/posts/stp-1/stp_mac_bridge.png)

You can see it clearly here: `32769 (32768, 1)`. Base priority 32768, sys-id-ext 1.

---

### Predicting the result before looking

Before typing a single `show` command, I tried to work out on paper what STP would do. It's a good habit: if your prediction doesn't match reality, that's where you learn something.

#### Step 1: Root bridge

All priorities are equal, so lowest MAC wins. Comparing them:

`502c...` < `5068...` < `50c6...` < `50d8...` < `50f4...`

**ASW1 is the root bridge.** An access switch. Not DSW1, not DSW2, but a switch at the edge of the network that has PCs plugged into it.

This is exactly the kind of thing that happens in real networks. Nobody chose it. It just happens to have the lowest MAC, which often means it's the oldest box in the rack. Remember this, it's the root (pun intended) of a lot of the weird behavior I saw at the client.

#### Step 2: Root ports

Every link is 1 Gbps, so cost 4 per hop.

| Switch | Candidates | Cost to root | Winner | Why |
|---|---|---|---|---|
| DSW1 | Gi0/2, Gi0/3 (both to ASW1) | 4 / 4 | **Gi0/2** | Same cost, same sender BID (ASW1), so sender port ID decides: ASW1 Gi0/0 (128.1) beats ASW1 Gi0/1 (128.2) |
| DSW2 | Gi0/2 (direct to ASW1) | 4 | **Gi0/2** | Direct link, nothing beats it |
| ASW2 | Gi0/3 (direct to ASW1) | 4 | **Gi0/3** | Direct link |
| ASW3 | Gi0/0 (via DSW1), Gi0/1 (via DSW2) | 8 / 8 | **Gi0/0** | Same cost, so sender BID decides: DSW1 (5068...) is lower than DSW2 (50f4...) |

The DSW1 case is a nice detail. People often think the tiebreak is the *local* port number. It's not, it's the port ID **of the neighbor sending the BPDU**. Here it lands on the same answer either way, but it won't always.

#### Step 3: Designated and blocked ports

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

### Checking against reality

Now let's see if the switches agree.

#### ASW1 (the root)

![ASW1 show spanning-tree vlan 1](/img/posts/stp-1/asw1_show_spa_vlan_1.png)

`This bridge is the root`. Every port is Designated / Forwarding, which is always the case on the root bridge. No root port, because it *is* the root.

#### DSW1

![DSW1 show spanning-tree vlan 1](/img/posts/stp-1/dsw1_show_spa_vlan_1.png)

- Root port: **Gi0/2**, cost 4.
- **Gi0/3** Alternate / Blocking, the second link to ASW1.
- Gi0/0, Gi0/1 (toward DSW2), Gi1/0 (ASW2), Gi1/1 (ASW3): Designated.

#### DSW2

![DSW2 show spanning-tree vlan 1](/img/posts/stp-1/dsw2_show_spa_vlan_1.png)

- Root port: **Gi0/2**, cost 4.
- **Gi0/0, Gi0/1** blocked (both links to DSW1).
- **Gi0/3** blocked (link to ASW2).
- Gi1/0 toward ASW3: Designated.

DSW2 is the one that loses everywhere. Highest MAC in the lab, so every tie goes against it. Three of its uplinks are doing nothing.

#### ASW2

![ASW2 show spanning-tree vlan 1](/img/posts/stp-1/asw2_show_spa_vlan_1.png)

- Root port: **Gi0/3**, the direct link to ASW1.
- **Gi0/0** (to DSW1) blocked.
- Gi0/1 (to DSW2) Designated, because ASW2 beats DSW2 on BID.

That last one is a bit funny: an access switch being designated over a distribution switch on their shared link. Again, nobody decided that, the MAC addresses did.

#### ASW3

![ASW3 show spanning-tree vlan 1](/img/posts/stp-1/asw3_show_spa_vlan_1.png)

- Root port: **Gi0/0** toward DSW1, root cost 8.
- **Gi0/1** toward DSW2 Alternate / Blocking.

Everything matches the prediction. Good. Now let's break something.

---

### Breaking a link and watching STP react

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

#### After convergence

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

### What I take away from all this

Default STP *works*. It found a loop-free tree, it blocked the right ports according to its rules, and it recovered when I broke a link. No issue there.

The problem is that the rules don't know anything about your design:

- **The root bridge was an access switch**, chosen purely because of its MAC address. In a real network that's usually the oldest switch, sometimes a small switch under a desk.
- **The link between the two distribution switches was completely blocked**, so traffic takes a detour through the access layer.
- **DSW2 is mostly idle**: three of its uplinks are blocking just because it has the highest MAC.
- **Convergence takes 30 to 50 seconds**, and every topology change flushes MAC tables across the domain.

None of this is a bug. It's what happens when you let STP decide everything by itself. And that's basically what I found at the client: nobody had ever told STP what the network was supposed to look like, so it made its own choices, and every change made it start over.

---

## Part 2: Taking Control of the Root Bridge {#part-2}

### Where we left off

In [Part 1](#part-1), we left STP alone and watched what it decided by itself. It wasn't pretty:

- **ASW1, an access switch, became the root bridge** just because it had the lowest MAC address.
- **Both links between DSW1 and DSW2 were blocked**, so traffic between the two distribution switches had to go down through ASW1 and back up.
- **DSW2 was mostly idle**: three of its uplinks were blocking because it had the highest MAC in the lab.

That's more or less what I found at the client: nobody had ever told STP where the root should be, so it picked one on its own. In this part, we fix that. We decide which switch is root, which one takes over if the root dies, and we use the fact that Cisco runs one spanning tree per VLAN to spread the traffic over both distribution switches.

But first, the lab needs some VLANs. Running everything in VLAN 1 is not realistic, and you can't show per-VLAN behavior with a single VLAN.

---

### Upgrading the lab: VLANs, trunks and a router

#### VLANs with VTP

I didn't want to create the same VLANs by hand on five switches, so I used VTP. DSW1 is the VTP server, every other switch is a client, all in the domain `hamza.lab`.

On DSW1, I set the domain and created VLANs 10, 20, 30, 40 and 99:

![VTP server on DSW1](/img/posts/stp-2/vtp_server_dsw1.png)

On every other switch, same domain, client mode:

![VTP client on the other switches](/img/posts/stp-2/vtp_client_all_other_switches.png)

A few seconds later, the VLANs show up everywhere:

![show vlan on the other switches](/img/posts/stp-2/show_vlans_all_other_switches.png)

Quick warning since we're talking about things that take networks down: VTP is handy in a lab, but in production it has its own way of ruining your day. If someone plugs in a switch with a higher configuration revision number and the same domain, it can overwrite (or wipe) the VLAN database across the whole domain. Plenty of people run VTP transparent or off in production for exactly that reason. In this lab, it's fine.

#### Access ports for the PCs

Each PC goes into its own VLAN:

| PC | Switch / Port | VLAN |
|---|---|---|
| PC1 | ASW1 Gi1/0 | 10 |
| PC2 | ASW1 Gi1/1 | 30 |
| PC3 | ASW2 Gi1/0 | 20 |
| PC4 | ASW2 Gi1/1 | 40 |
| PC5 | ASW3 Gi1/0 | 10 |
| PC6 | ASW3 Gi1/1 | 30 |

```
interface GigabitEthernet1/0
 switchport mode access
 switchport access vlan 10
interface GigabitEthernet1/1
 switchport mode access
 switchport access vlan 30
```

![Access port configuration](/img/posts/stp-2/config_access_ports_pcs.png)

#### Trunks between switches

Every link between two switches has to be a trunk, otherwise only one VLAN goes through it and the per-VLAN trees we're about to build won't make sense. That includes the two DSW1–DSW2 links, and the link from DSW1 to the router.

```
interface GigabitEthernet0/2
 switchport trunk encapsulation dot1q
 switchport mode trunk
```

![Trunk configuration on DSW1](/img/posts/stp-2/trunk_dsws.png)

#### Router on a stick

I also added R1 on top of DSW1 (Gi1/2) to route between VLANs, with one sub-interface per VLAN:

| Sub-interface | VLAN | Gateway |
|---|---|---|
| Gi0/0.10 | 10 | 192.168.10.1 |
| Gi0/0.20 | 20 | 192.168.20.1 |
| Gi0/0.30 | 30 | 192.168.30.1 |
| Gi0/0.40 | 40 | 192.168.40.1 |

![Router on a stick on R1](/img/posts/stp-2/router_on_a_stick.png)

STP doesn't care about the router at all, it's just there so the lab looks like a real network. Keep it in mind though, it'll matter at the end of this post.

---

### One tree per VLAN, same bad root

Cisco switches run **PVST+** by default: Per-VLAN Spanning Tree. Every VLAN gets its own STP instance, its own root election and its own set of blocked ports. That's why the priority shows up as `32768 + VLAN ID`, as we saw in Part 1.

So now that we have six VLANs, we have six spanning trees. Let's see who won each election:

![ASW1 is root on all VLANs](/img/posts/stp-2/asw1_is_root_on_all_vlans.png)

ASW1. In **every** VLAN. Priority 32769 for VLAN 1, 32778 for VLAN 10, 32788 for VLAN 20, and so on.

That makes sense: every switch has the same base priority (32768), and in each VLAN they all add the same VLAN ID. So the comparison always comes down to the MAC address, and ASW1 always wins. PVST+ gives us six trees, but out of the box they're all the same tree. Six times the BPDUs for zero benefit.

---

### The plan

Here's what I want:

| VLANs | Root primary | Root secondary |
|---|---|---|
| 1, 10, 20 | **DSW1** | DSW2 |
| 30, 40 | **DSW2** | DSW1 |

Two goals here:

1. **The root is on the distribution layer**, where it belongs, not on an access switch somewhere at the edge.
2. **The load is split.** VLANs 1/10/20 will use the uplinks toward DSW1, VLANs 30/40 will use the uplinks toward DSW2. Links that are blocked for one group of VLANs will be forwarding for the other. Instead of half the uplinks doing nothing, they all carry something.

And the secondary is there so that if one distribution switch dies, the other one takes over the root role, instead of the election falling back to... ASW1, again.

---

### `root primary` and `root secondary`

On DSW1:

```
spanning-tree vlan 1,10,20 root primary
spanning-tree vlan 30,40 root secondary
```

![Making DSW1 root on VLAN 1, 10, 20](/img/posts/stp-2/making_dsw1_root_on_1_10_20.png)

On DSW2, the mirror image:

```
spanning-tree vlan 30,40 root primary
spanning-tree vlan 1,10,20 root secondary
```

![DSW2 primary for 30/40, secondary for 1/10/20](/img/posts/stp-2/sw2_primary_3040_sec_11020.png)

> **Note:** In the screenshot, I typed `spanning-tree vlan 1,20,30 root secondary` by mistake. VLAN 10 was missing, and VLAN 30 shouldn't be there since DSW2 is its primary. I corrected it right after to `spanning-tree vlan 1,10,20 root secondary`, which is what you'll see reflected in all the outputs below.

What do these commands actually do? They're not a special "root mode." They're macros that just change the bridge priority:

- **`root primary`** looks at the current root's priority. If it's higher than 24576, it sets yours to **24576**. If the current root already has 24576 or lower, it sets yours to 4096 below it.
- **`root secondary`** sets your priority to **28672**. Lower than the default (32768), higher than the primary.

So after this, for VLAN 10 for example:

| Switch | Priority | Bridge ID priority (prio + VLAN) |
|---|---|---|
| DSW1 | 24576 | 24586 |
| DSW2 | 28672 | 28682 |
| ASWs | 32768 | 32778 |

One thing to keep in mind: the macro runs **once**. It calculates a value when you type the command and writes it into the config as a regular priority. It doesn't watch the network afterwards. If someone later plugs in a switch with priority 4096, it'll take over the root role and your "primary" won't fight back. That's why a lot of people prefer setting the value explicitly (`spanning-tree vlan 10 priority 24576`) so they know exactly what's in the config. And it's also why Root Guard exists (more on that in [Part 4](#part-4)).

#### Checking the root per VLAN

![show spanning-tree root on DSW1](/img/posts/stp-2/show_root_dsw1.png)

![show spanning-tree root on DSW2](/img/posts/stp-2/show_root_dsw2.png)

- VLANs 1, 10, 20: **DSW1 is the root**. DSW2 reaches it through Gi0/0, cost 4.
- VLANs 30, 40: **DSW2 is the root**. DSW1 reaches it through Gi0/0, cost 4.

And notice **VLAN 99**: the root is still ASW1 (502c.9500.2f00, priority 32867). I didn't include it in any command, so it stayed on default and the lowest MAC won again. It's a small thing in a lab, but it's exactly the kind of thing that happens in real life: someone adds a VLAN later, forgets the STP config, and that VLAN quietly gets its root on whatever old switch has the lowest MAC. When you set root priorities, think about **every** VLAN, including the ones you'll create next year.

---

### Predicting the tree for VLANs 1, 10, 20 (DSW1 as root)

Same approach as Part 1: work it out on paper first, then compare.

**Root ports** (every link is cost 4):

| Switch | Root port | Why |
|---|---|---|
| DSW2 | Gi0/0 | Gi0/0 and Gi0/1 both reach DSW1 at cost 4. Same sender BID, so sender port ID decides: DSW1 Gi0/0 (128.1) beats DSW1 Gi0/1 (128.2) |
| ASW1 | Gi0/0 | Gi0/0 and Gi0/1 both go to DSW1. Gi0/0 connects to DSW1 Gi0/2 (128.3), Gi0/1 to DSW1 Gi0/3 (128.4). Lower sender port ID wins |
| ASW2 | Gi0/0 | Direct link to DSW1 (Gi1/0), cost 4 |
| ASW3 | Gi0/0 | Direct link to DSW1 (Gi1/1), cost 4 |

**The other links:**

| Link | Designated side | Blocked side | Why |
|---|---|---|---|
| DSW1 Gi0/1 – DSW2 Gi0/1 | DSW1 | **DSW2 Gi0/1** | DSW1 is root, all its ports are designated |
| DSW1 Gi0/3 – ASW1 Gi0/1 | DSW1 | **ASW1 Gi0/1** | Same |
| DSW2 Gi0/2 – ASW1 Gi0/2 | DSW2 | **ASW1 Gi0/2** | Both advertise cost 4, DSW2's priority (28682) beats ASW1's (32778) |
| DSW2 Gi0/3 – ASW2 Gi0/1 | DSW2 | **ASW2 Gi0/1** | Same logic, DSW2 has the better priority |
| DSW2 Gi1/0 – ASW3 Gi0/1 | DSW2 | **ASW3 Gi0/1** | Same |
| ASW1 Gi0/3 – ASW2 Gi0/3 | ASW1 | **ASW2 Gi0/3** | Both cost 4, same priority, ASW1's MAC (502c) is lower than ASW2's (50c6) |

Six blocked ports, as expected with 10 inter-switch links and 5 switches.

Notice how the secondary priority on DSW2 changes things: in Part 1, DSW2 lost every tie because of its MAC. Now, with 28672, it beats every access switch, so it's designated on all its links toward the access layer.

![Prediction for VLAN 1, 10, 20 with DSW1 as root](/img/posts/stp-2/prediction_vlan_11020_as_dsw1_root.png)

The yellow paths are the active tree. Look at the top: **the DSW1–DSW2 link Gi0/0 is now forwarding.** In Part 1, both of those links were blocked. Now the two distribution switches talk directly, and every access switch is exactly one hop away from the root.

#### Verifying on VLAN 10

**DSW1**: root bridge, every port designated / forwarding.

![DSW1 ports in VLAN 10](/img/posts/stp-2/dsw1_ports_vlan_10.png)

**DSW2**: root port Gi0/0, Gi0/1 blocked, designated on everything toward the access layer. Bridge priority 28682 (28672 + 10), that's our secondary.

![DSW2 ports in VLAN 10](/img/posts/stp-2/dsw2_ports_vlan_10.png)

**ASW1**: root port Gi0/0, Gi0/1 and Gi0/2 blocked, Gi0/3 designated toward ASW2, Gi1/0 designated toward PC1.

![ASW1 ports in VLAN 10](/img/posts/stp-2/asw1_ports_vlan_10.png)

**ASW2**: root port Gi0/0, Gi0/1 and Gi0/3 blocked.

![ASW2 ports in VLAN 10](/img/posts/stp-2/asw2_ports_vlan_10.png)

Small detail on ASW2: there's no Gi1/0 or Gi1/1 in the list. That's because PC3 is in VLAN 20 and PC4 in VLAN 40, and `show spanning-tree vlan 10` only lists ports that are actually in VLAN 10 (access ports in that VLAN, plus trunks carrying it). Another reminder that each VLAN really has its own tree.

**ASW3**: root port Gi0/0, Gi0/1 blocked, Gi1/0 designated toward PC5.

![ASW3 ports in VLAN 10](/img/posts/stp-2/asw3_ports_vlan_10.png)

Everything matches the prediction.

---

### Predicting the tree for VLANs 30, 40 (DSW2 as root)

Now the mirror. DSW2 is root, DSW1 is secondary with 28672.

| Switch | Root port | Blocked ports |
|---|---|---|
| DSW1 | Gi0/0 (sender port ID DSW2 Gi0/0 wins the tie) | Gi0/1 |
| ASW1 | Gi0/2 (direct to DSW2) | Gi0/0, Gi0/1 (DSW1 is designated on both, better priority) |
| ASW2 | Gi0/1 (direct to DSW2) | Gi0/0 (toward DSW1), Gi0/3 (toward ASW1, ASW1 has the lower MAC) |
| ASW3 | Gi0/1 (direct to DSW2) | Gi0/0 (toward DSW1) |

![Prediction for VLAN 30, 40 with DSW2 as root](/img/posts/stp-2/prediction_vlan_3040_as_dsw2_root.png)

Compare the two predictions side by side and you see the point of the whole exercise:

| Link | VLANs 1, 10, 20 | VLANs 30, 40 |
|---|---|---|
| ASW1 Gi0/0 → DSW1 | Forwarding (root port) | Blocked |
| ASW1 Gi0/2 → DSW2 | Blocked | Forwarding (root port) |
| ASW2 Gi0/0 → DSW1 | Forwarding (root port) | Blocked |
| ASW2 Gi0/1 → DSW2 | Blocked | Forwarding (root port) |
| ASW3 Gi0/0 → DSW1 | Forwarding (root port) | Blocked |
| ASW3 Gi0/1 → DSW2 | Blocked | Forwarding (root port) |

Every access switch now uses **both** of its uplinks. Not for the same VLAN (that would be a loop) but each uplink carries a different group of VLANs. In Part 1, half of those links were sitting there doing nothing. That's basic per-VLAN load sharing, and it costs four lines of config.

One honest caveat: R1, the router, is only connected to DSW1. So when PC2 (VLAN 30) wants to reach its gateway, its traffic goes up to DSW2 (the VLAN 30 root), then across the DSW1–DSW2 link to reach R1. Not a big deal in a lab, but in a real design you'd want the STP root for a VLAN to line up with the active default gateway for that VLAN (with HSRP or VRRP on the distribution switches). Otherwise, you build a nice tree and then send half the traffic across the core link anyway.

---

### Testing the secondary: killing DSW1

The secondary root only matters if it actually takes over. So let's take DSW1 out completely by shutting all its ports:

```
DSW1(config)# interface range g0/0-3, g1/0-3
DSW1(config-if-range)# shutdown
```

![Shutting down all DSW1 ports](/img/posts/stp-2/shutdown_dsw1_all_ports.png)

(This also cuts the link to R1, so inter-VLAN routing is gone during this test. We're only looking at Layer 2 here.)

Now, on DSW2:

![DSW2 takes over VLAN 1, 10, 20](/img/posts/stp-2/dsw2_takes_over_11020.png)

DSW2 is now the root for **every** VLAN except 99: 28673 for VLAN 1, 28682 for VLAN 10, 28692 for VLAN 20 (secondary priority), and still 24606 / 24616 for VLANs 30 and 40 (primary).

That's exactly the point of the secondary. Without it, when DSW1 died, every switch would have had the default priority again, and the election would have gone straight back to the lowest MAC: ASW1. The root would have moved from the distribution layer to an access switch, in the middle of an outage.

And VLAN 99? Root is still ASW1, reached through Gi0/2. Since nobody configured it, it doesn't benefit from any of this. Same lesson as before.

One more thing to remember: this failover isn't instant. For the access switches, losing DSW1 is an *indirect* failure from the root's point of view, so they wait for Max Age (20s) before giving up on the old root, then go through listening and learning (15s + 15s). That's up to 50 seconds of disruption with classic STP. We'll deal with that when we get to Rapid PVST+.

---

### What I take away from this part

- **Never leave root placement to chance.** With default priorities, the lowest MAC wins, and it's usually the wrong switch. Four lines of config fixed it.
- **Always configure a secondary.** If the root dies and there's no secondary, the election goes back to MAC addresses.
- **PVST+ is only useful if you make it useful.** Six VLANs with the same root is six identical trees. Splitting roots between distribution switches lets every uplink carry traffic.
- **Cover every VLAN.** VLAN 99 is the proof: one forgotten VLAN, and its root stays on an access switch.
- **`root primary` is a one-time macro**, not a protection. It doesn't stop another switch from taking over later.

Looking back at the client: a big part of their problem was that the root wasn't where anyone thought it was, so every change at the edge could move it and trigger a reconvergence across the whole L2 domain. Pinning the root on the core with a proper secondary was one of the first things that made the network stop moving under our feet.

---

## Part 3: Path Tuning with Cost and Port-Priority {#part-3}

### Where we are

In [Part 2](#part-2), we put the root bridges where they belong: DSW1 for VLANs 1, 10 and 20, DSW2 for VLANs 30 and 40, each one secondary for the other. That decides the *center* of each tree.

But the root is only half the story. Once the root is fixed, every other switch still has to pick **which of its ports leads to the root**, and that choice decides which links carry traffic and which ones sit there blocking. Most of the time the default choice is fine. Sometimes it isn't: a link is slower than the others, it goes through a box you don't trust, or you just want the traffic to take a specific path.

That's what this part is about. No more moving the root. We're going to bend the paths *around* it, with two tools:

- **Port cost**: changes how "expensive" a link looks.
- **Port priority**: breaks ties between links that look the same.

At the client, this was the part that made me slow down. Changing a cost or a priority looks harmless, one line on one interface. But every one of these changes triggers a reconvergence, and on their network that meant 30 seconds of outage each time. You'll see it in the screenshots: every change puts a port back into *listening*.

---

### Quick reminder: how a switch picks its root port

When a non-root switch has several ways to reach the root, it compares them in this order and stops at the first difference:

| Order | Criteria | Where it comes from |
|---|---|---|
| 1 | Lowest **root path cost** | Cost advertised by the neighbor + cost of my own port |
| 2 | Lowest **sender Bridge ID** | The neighbor's priority + MAC |
| 3 | Lowest **sender port priority** | The neighbor's port priority |
| 4 | Lowest **sender port number** | The neighbor's port number |

Keep an eye on the word *sender*. Steps 2 to 4 are about the **neighbor**, not about you. That's going to matter a lot in the second half of this post.

---

### Part A: Changing the path with port cost

#### The goal

Here's ASW2 in VLAN 10 (DSW1 is the root):

![ASW2 in VLAN 10, goal is to put Gi0/3 in forwarding](/img/posts/stp-3/show_spa_vlan_10_goal_change_g0.3_to_fwd.png)

ASW2 has three ways to reach DSW1:

| Port | Goes to | Root path cost |
|---|---|---|
| Gi0/0 | DSW1 directly | 0 + 4 = **4** |
| Gi0/1 | DSW2, then DSW1 | 4 + 4 = 8 |
| Gi0/3 | ASW1, then DSW1 | 4 + 4 = 8 |

Gi0/0 wins easily, it's the direct link. Gi0/1 and Gi0/3 are blocked.

For the exercise, let's say I want ASW2 to reach DSW1 **through ASW1** (Gi0/3). In real life, you'd do this for a reason, like the direct uplink being a slower or less reliable link. Here it's just to see how STP reacts.

#### Attempt 1: make the direct link more expensive

The obvious idea: make Gi0/0 more expensive than the path through ASW1. The path via ASW1 costs 8, so I set Gi0/0 to 9:

```
ASW2(config)# interface g0/0
ASW2(config-if)# spanning-tree cost 9
```

![Setting Gi0/0 cost to 9, but Gi0/1 wins](/img/posts/stp-3/not_what_we_want_cuz_dsw2_have_higher_priority.png)

Gi0/0 lost its root port role, good. But the new root port is **Gi0/1**, toward DSW2. Not Gi0/3.

Why? Let's redo the math:

| Port | Root path cost | Sender Bridge ID |
|---|---|---|
| Gi0/0 | 0 + 9 = 9 | DSW1 |
| Gi0/1 | 4 + 4 = **8** | DSW2 (priority **28682**) |
| Gi0/3 | 4 + 4 = **8** | ASW1 (priority 32778) |

Gi0/1 and Gi0/3 are tied at 8. So STP goes to step 2 and compares the neighbors' Bridge IDs. DSW2 has priority 28682 because it's the root secondary we configured in Part 2. ASW1 still has the default 32778. Lower wins, so DSW2 wins, and Gi0/1 becomes the root port.

This is a good example of how settings interact. The secondary root priority we set in Part 2 for a completely different reason (failover) ends up deciding a tie here. When you tune STP, you're never tuning one thing in isolation.

#### Attempt 2: push Gi0/1 out of the way too

To get Gi0/3, I need Gi0/1 to stop being equal to it. Setting Gi0/1 to cost 5 makes that path 4 + 5 = 9:

```
ASW2(config)# interface g0/1
ASW2(config-if)# spanning-tree cost 5
```

![Gi0/1 cost 5, Gi0/3 becomes root port](/img/posts/stp-3/yess_thats_what_we_want.png)

Now the table looks like this:

| Port | Root path cost |
|---|---|
| Gi0/0 | 0 + 9 = 9 |
| Gi0/1 | 4 + 5 = 9 |
| Gi0/3 | 4 + 4 = **8** |

Gi0/3 is the root port, root cost 8. It's in **LIS** (listening) though, not forwarding yet. Look also at the **Aging Time: 15 sec**: same thing we saw in Part 1, a topology change just happened and the MAC table is being flushed faster.

A bit later, it's fully converged:

![Gi0/3 root port in forwarding](/img/posts/stp-3/good.png)

Gi0/3: Root / FWD. Aging time is back to 300. ASW2 now reaches DSW1 through ASW1.

Two things worth remembering from this:

1. **It took two changes, not one.** Raising the cost on the "bad" link isn't enough if there are other paths. You have to look at *all* the alternatives, otherwise you just push the traffic to a third path you didn't expect.
2. **`spanning-tree cost` on an interface applies to every VLAN on that port.** I only cared about VLAN 10 here, but Gi0/0 and Gi0/1 are trunks carrying VLANs 1 to 99. In this lab it didn't break anything for VLANs 30 and 40 (Gi0/1 is still the best way to DSW2), but in a real network you'd want to check, or use the per-VLAN version: `spanning-tree vlan 10 cost 9`.

#### Side experiment: the long path cost method

While I was there, I wanted to see what happens with the other cost method. By default, Cisco uses the **short** method (the old 802.1D values), where a 1 Gbps link costs 4. There's also a **long** method (802.1t), made for faster links, where 1 Gbps costs 20000, 10 Gbps costs 2000, and so on.

I switched ASW2 only:

```
ASW2(config)# spanning-tree pathcost method long
```

![Switching ASW2 to long path cost method](/img/posts/stp-3/switch_to_past_cost_long_just_to_see.png)

Look at the costs:

| Port | Port cost | Why |
|---|---|---|
| Gi0/0 | 9 | Manually set, doesn't change |
| Gi0/1 | 5 | Manually set, doesn't change |
| Gi0/3 | **20000** | Default cost, now using the long scale |

And the root port jumps back to **Gi0/0**, with root cost 9. Gi0/3 now costs 20000 + 4 = 20004, which is huge compared to the others. Gi0/0 (0 + 9) and Gi0/1 (4 + 5) tie at 9, and DSW1 wins the tie on Bridge ID.

So one global command on one switch completely changed the path, without touching any interface. And the result is meaningless: ASW2 is now comparing costs on the long scale (20000) with costs on the short scale (the 4 advertised by its neighbors) and with manual values I picked for the short scale (9 and 5).

The lesson: **the path cost method has to be the same on every switch in the network.** If you go long, go long everywhere, and recheck any manual cost you've set, because those don't get converted. Mixing them is exactly the kind of thing that produces a tree nobody can explain later.

---

### Part B: Port priority, and why you set it on the other switch

#### The situation

Now ASW1 in VLAN 10. It has two links to DSW1 (the root):

![ASW1 before port priority change](/img/posts/stp-3/before_port_priority_change.png)

| ASW1 port | Connected to | Root path cost | Sender BID | Sender port ID |
|---|---|---|---|---|
| Gi0/0 | DSW1 Gi0/2 | 4 | DSW1 | **128.3** |
| Gi0/1 | DSW1 Gi0/3 | 4 | DSW1 | 128.4 |

Same cost, same neighbor. The tie goes all the way down to the sender port ID, and DSW1 Gi0/2 (128.3) beats DSW1 Gi0/3 (128.4). So Gi0/0 is root port, Gi0/1 is blocked.

Let's say I want ASW1 to use Gi0/1 instead.

#### The trap

The first instinct is to go on ASW1 and change something on Gi0/1. But look at the table again: what's being compared is the **sender** port ID, meaning DSW1's ports. ASW1's own port priority isn't part of its root port decision at all. You could change it all day on ASW1 and nothing would happen.

The setting has to go on **DSW1**, the upstream switch, on the port facing the link we want to win:

```
DSW1(config)# interface g0/3
DSW1(config-if)# spanning-tree vlan 10 port-priority 64
```

![Changing port-priority on DSW1 Gi0/3](/img/posts/stp-3/change_uplink_dsw1_port-priority.png)

Default port priority is 128. Lower is better. And unlike the cost, this one I set **per VLAN**, so only VLAN 10 is affected.

#### The result

![ASW1 after port priority change](/img/posts/stp-3/after_port_priority_change.png)

Gi0/1 is now the root port, Gi0/0 is blocked. DSW1 now advertises Gi0/3 as 64.4 and Gi0/2 as 128.3, so 64.4 wins and ASW1 switches over. Root cost stays at 4, because both links cost the same. Only the tiebreaker changed.

The ASW1 output alone doesn't show it, but you can see the new value on DSW1 itself with `show spanning-tree vlan 10`: Gi0/3 shows up as `64.4` in the Prio.Nbr column.

#### When would you actually use this?

Port priority only works in a specific situation: **two or more parallel links between the same two switches**, with the same cost. That's exactly what we have between DSW1 and ASW1. In that case, cost and Bridge ID can't break the tie, so port priority is the clean way to choose which link forwards.

If the links go to *different* switches, port priority won't help you (the decision happens earlier, at the Bridge ID step). In that case, cost is your tool.

And honestly, in a modern network, two parallel links between the same switches should usually be an EtherChannel, so STP sees one logical link and both cables carry traffic. But that's a topic for another day.

---

### Putting everything back

At the end of the lab, I removed everything to get back to the Part 2 state:

```
ASW2(config)# spanning-tree pathcost method short
ASW2(config)# interface g0/0
ASW2(config-if)# no spanning-tree cost
ASW2(config-if)# interface g0/1
ASW2(config-if)# no spanning-tree cost

DSW1(config)# interface g0/3
DSW1(config-if)# no spanning-tree vlan 10 port-priority
```

Each of those also caused a reconvergence, by the way. Undoing a change costs the same as making it.

---

### What I take away from this part

- **Cost changes the path, priority breaks ties.** Cost is the main tool. Port priority only matters when everything else is equal.
- **Look at all the alternatives before changing a cost.** My first change pushed the traffic to a path I didn't want, because of a tie I hadn't thought about.
- **Settings interact.** The secondary root priority from Part 2 decided a tie in this part.
- **Interface cost applies to all VLANs, unless you use the per-VLAN command.**
- **Port priority is configured on the upstream switch**, because the downstream switch compares the *sender's* port ID.
- **Use the same path cost method everywhere.** Mixing short and long gives you a tree that makes no sense.
- **Every change triggers a reconvergence.** In this lab, it's a few lines in LIS. On a production network running classic STP, it's up to 30 to 50 seconds of outage, every single time.

That last point is the one that hit hardest at the client. Each "small tweak" to fix something was itself a mini outage. Which brings us to the obvious question: why does it take this long, and how do we make it faster?

---

## Part 4: Edge Features and Rapid PVST+ {#part-4}

### Where we are

So far:

- **[Part 1](#part-1)**: default STP picked an access switch as root and blocked the links between the distribution switches.
- **[Part 2](#part-2)**: we put the roots on DSW1 and DSW2, with a secondary for each, and split VLANs between them.
- **[Part 3](#part-3)**: we bent the paths with cost and port priority.

The tree now looks the way we want. But two problems we saw along the way are still there, and they're the ones that made the client's network feel so fragile:

1. **Everything is slow.** Every port, even a port with a single PC on it, goes through listening and learning before forwarding. That's 30 seconds. A failure on an uplink is 30 to 50 seconds.
2. **Everything triggers topology changes.** Every time a port goes up or down, STP sends a Topology Change Notification, and every switch in the VLAN shortens its MAC aging time to 15 seconds.

This part fixes both. First on the edge (the ports where PCs plug in), then on the uplinks, and finally by changing the protocol itself to Rapid PVST+.

---

### Part A: The edge

#### The problem: a PC port behaves like a switch port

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

#### PortFast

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

#### BPDU Guard: protecting PortFast from itself

Now back to that warning. PortFast assumes there's a PC behind the port. What if someone plugs in a switch? Someone brings a small unmanaged switch from home to get more ports at their desk, or a cable gets connected back into the wall by mistake. With PortFast, that port goes to forwarding immediately, and you can get a loop before STP has time to react.

BPDU Guard is the safety net. A PC never sends BPDUs. So if a BPDU shows up on an edge port, something is wrong, and the switch shuts the port down.

```
ASW1(config)# interface range g1/0, g1/1
ASW1(config-if-range)# spanning-tree bpduguard enable
```

![BPDU Guard on the PC ports](/img/posts/stp-4/stp_bpduguard.png)

PortFast and BPDU Guard should basically always go together on user ports. PortFast for speed, BPDU Guard for safety. Globally, `spanning-tree portfast edge bpduguard default` enables BPDU Guard on every port that has PortFast.

#### Simulating a switch on an edge port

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

#### A word on Root Guard

BPDU Guard protects ports where *nothing* should send BPDUs. **Root Guard** is for ports where BPDUs are fine, but a better root is not: typically the distribution switch ports facing the access layer. If a BPDU claiming a better root shows up on such a port, the port goes into a "root-inconsistent" state instead of letting the root move. After all the work in Part 2 to put the roots on DSW1 and DSW2, that's the feature that keeps them there.

---

### Part B: The uplinks

#### UplinkFast (the old way)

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

### Part C: Rapid PVST+

#### What changes with RSTP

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

#### Enabling it

One command, on every switch:

```
DSW2(config)# spanning-tree mode rapid-pvst
```

![Changing all switches to Rapid PVST+](/img/posts/stp-4/change_to_all_switches_rstp.png)

Do it on **all** switches. RSTP is backward compatible: if a port hears classic 802.1D BPDUs from a neighbor, it falls back to classic STP on that port, with the old timers. One forgotten switch and you're back to 30 seconds on part of the network.

UplinkFast becomes pointless at this point, since RSTP does the same thing natively. It's inactive in Rapid PVST+ mode, and it's cleaner to just remove it from the config.

#### Same failure, new protocol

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

### Before and after

| Event | Classic PVST+ | With PortFast / UplinkFast | Rapid PVST+ |
|---|---|---|---|
| PC port comes up | 30 s + 2 TCNs | Immediate, no TCN | Immediate (edge port), no TC |
| Access switch loses its root port | ~30 s | ~1 ms (UplinkFast) | A few ms |
| Indirect failure | Up to 50 s | BackboneFast needed | ~6 s detection at most, then fast |
| Switch plugged into a user port | Possible loop | err-disabled (BPDU Guard) | err-disabled (BPDU Guard) |

---

### What I take away from this part

- **Mark every host port as edge (PortFast).** It's not just about speed: edge ports don't generate topology changes, which means less MAC flushing and less flooding across the whole VLAN.
- **Never use PortFast without BPDU Guard.** PortFast trusts the port, BPDU Guard checks that the trust is deserved.
- **UplinkFast and BackboneFast are history.** Good to know because you'll still see them in old configs, but RSTP does their job better.
- **Run Rapid PVST+ on every switch.** One switch left in classic mode drags its links back to 30-second convergence.
- **RSTP doesn't change the tree, it changes the speed.** Everything from Parts 1 to 3 (root placement, costs, priorities) still applies.

---

## Wrapping up

We started with a network where STP made every decision on its own: an access switch as root, the link between the two distribution switches blocked, and 30 seconds of outage every time something moved. From there:

1. **[Part 1](#part-1)**: we watched what default STP decides, and why it's rarely what you want.
2. **[Part 2](#part-2)**: we put the root on the distribution layer, added a secondary, and split the VLANs between DSW1 and DSW2 so every uplink carries traffic.
3. **[Part 3](#part-3)**: we bent the paths with cost and port priority, and saw how one small change can push traffic somewhere you didn't expect.
4. **[Part 4](#part-4)**: we made the edge fast and safe with PortFast and BPDU Guard, then swapped timers for negotiation with Rapid PVST+. The same failure went from about 30 seconds of outage to a single lost ping.

Looking back at the client: if I had to pick the three things that matter most in a network like theirs, it would be these. Put the root where it belongs. Mark every user port as edge with BPDU Guard. Run Rapid PVST+ everywhere. None of them is complicated, but together they're the difference between a network that falls over every time someone touches it and one that barely notices.

STP isn't exciting, and that's the point. Once it's configured on purpose instead of left on defaults, you stop noticing it. That's exactly how a Layer 2 network should feel.