---
title: "Spanning Tree, Part 2: Taking Control of the Root Bridge"
subtitle: "VLANs, PVST+ and root primary/secondary: putting the root where it belongs and making every uplink carry traffic"
date: 2026-12-05 12:00:00 +0000
tags: [networking, stp, cisco]
section: networking
series: stp
background: "/img/posts/stp-1/bg-stp.jpg"
cover_position: "center 60%"
---

## Where we left off

In [Part 1]({% post_url 2026-12-05-Explore-default-STP %}), we left STP alone and watched what it decided by itself. It wasn't pretty:

- **ASW1, an access switch, became the root bridge** just because it had the lowest MAC address.
- **Both links between DSW1 and DSW2 were blocked**, so traffic between the two distribution switches had to go down through ASW1 and back up.
- **DSW2 was mostly idle**: three of its uplinks were blocking because it had the highest MAC in the lab.

That's more or less what I found at the client: nobody had ever told STP where the root should be, so it picked one on its own. In this part, we fix that. We decide which switch is root, which one takes over if the root dies, and we use the fact that Cisco runs one spanning tree per VLAN to spread the traffic over both distribution switches.

But first, the lab needs some VLANs. Running everything in VLAN 1 is not realistic, and you can't show per-VLAN behavior with a single VLAN.

---

## Upgrading the lab: VLANs, trunks and a router

### VLANs with VTP

I didn't want to create the same VLANs by hand on five switches, so I used VTP. DSW1 is the VTP server, every other switch is a client, all in the domain `hamza.lab`.

On DSW1, I set the domain and created VLANs 10, 20, 30, 40 and 99:

![VTP server on DSW1](/img/posts/stp-2/vtp_server_dsw1.png)

On every other switch, same domain, client mode:

![VTP client on the other switches](/img/posts/stp-2/vtp_client_all_other_switches.png)

A few seconds later, the VLANs show up everywhere:

![show vlan on the other switches](/img/posts/stp-2/show_vlans_all_other_switches.png)

Quick warning since we're talking about things that take networks down: VTP is handy in a lab, but in production it has its own way of ruining your day. If someone plugs in a switch with a higher configuration revision number and the same domain, it can overwrite (or wipe) the VLAN database across the whole domain. Plenty of people run VTP transparent or off in production for exactly that reason. In this lab, it's fine.

### Access ports for the PCs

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

### Trunks between switches

Every link between two switches has to be a trunk, otherwise only one VLAN goes through it and the per-VLAN trees we're about to build won't make sense. That includes the two DSW1–DSW2 links, and the link from DSW1 to the router.

```
interface GigabitEthernet0/2
 switchport trunk encapsulation dot1q
 switchport mode trunk
```

![Trunk configuration on DSW1](/img/posts/stp-2/trunk_dsws.png)

### Router on a stick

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

## One tree per VLAN, same bad root

Cisco switches run **PVST+** by default: Per-VLAN Spanning Tree. Every VLAN gets its own STP instance, its own root election and its own set of blocked ports. That's why the priority shows up as `32768 + VLAN ID`, as we saw in Part 1.

So now that we have six VLANs, we have six spanning trees. Let's see who won each election:

![ASW1 is root on all VLANs](/img/posts/stp-2/asw1_is_root_on_all_vlans.png)

ASW1. In **every** VLAN. Priority 32769 for VLAN 1, 32778 for VLAN 10, 32788 for VLAN 20, and so on.

That makes sense: every switch has the same base priority (32768), and in each VLAN they all add the same VLAN ID. So the comparison always comes down to the MAC address, and ASW1 always wins. PVST+ gives us six trees, but out of the box they're all the same tree. Six times the BPDUs for zero benefit.

---

## The plan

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

## `root primary` and `root secondary`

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

One thing to keep in mind: the macro runs **once**. It calculates a value when you type the command and writes it into the config as a regular priority. It doesn't watch the network afterwards. If someone later plugs in a switch with priority 4096, it'll take over the root role and your "primary" won't fight back. That's why a lot of people prefer setting the value explicitly (`spanning-tree vlan 10 priority 24576`) so they know exactly what's in the config. And it's also why Root Guard exists, but that's for a later part.

### Checking the root per VLAN

![show spanning-tree root on DSW1](/img/posts/stp-2/show_root_dsw1.png)

![show spanning-tree root on DSW2](/img/posts/stp-2/show_root_dsw2.png)

- VLANs 1, 10, 20: **DSW1 is the root**. DSW2 reaches it through Gi0/0, cost 4.
- VLANs 30, 40: **DSW2 is the root**. DSW1 reaches it through Gi0/0, cost 4.

And notice **VLAN 99**: the root is still ASW1 (502c.9500.2f00, priority 32867). I didn't include it in any command, so it stayed on default and the lowest MAC won again. It's a small thing in a lab, but it's exactly the kind of thing that happens in real life: someone adds a VLAN later, forgets the STP config, and that VLAN quietly gets its root on whatever old switch has the lowest MAC. When you set root priorities, think about **every** VLAN, including the ones you'll create next year.

---

## Predicting the tree for VLANs 1, 10, 20 (DSW1 as root)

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

### Verifying on VLAN 10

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

## Predicting the tree for VLANs 30, 40 (DSW2 as root)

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

## Testing the secondary: killing DSW1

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

## What I take away from this part

- **Never leave root placement to chance.** With default priorities, the lowest MAC wins, and it's usually the wrong switch. Four lines of config fixed it.
- **Always configure a secondary.** If the root dies and there's no secondary, the election goes back to MAC addresses.
- **PVST+ is only useful if you make it useful.** Six VLANs with the same root is six identical trees. Splitting roots between distribution switches lets every uplink carry traffic.
- **Cover every VLAN.** VLAN 99 is the proof: one forgotten VLAN, and its root stays on an access switch.
- **`root primary` is a one-time macro**, not a protection. It doesn't stop another switch from taking over later.

Looking back at the client: a big part of their problem was that the root wasn't where anyone thought it was, so every change at the edge could move it and trigger a reconvergence across the whole L2 domain. Pinning the root on the core with a proper secondary was one of the first things that made the network stop moving under our feet.

## Next up

In [Part 3]({% post_url 2026-12-05-path-tuning-cost-and-port-priority %}), we stop letting tie-breakers decide for us. Choosing the root is only half the job: once it's in place, STP still picks root ports and blocked ports on its own, using path cost and, when there's a tie, port ID. We'll look at **path tuning** with **port cost** and **port priority**: forcing which uplink becomes the root port, deciding which of two parallel links gets blocked, and understanding which switch each command actually has an effect on (spoiler: port-priority is set on the upstream side, not where you'd expect).

After that, we'll protect what we built with **PortFast**, **BPDU Guard** and **Root Guard**, and eventually move to Rapid PVST+.
