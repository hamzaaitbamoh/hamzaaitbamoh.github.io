---
title: "Spanning Tree, Part 3: Path Tuning with Cost and Port-Priority"
subtitle: "The root is fixed, now bend the paths around it: port cost, port priority, and why the second one is set on the other switch"
date: 2026-12-05 18:00:00 +0000
tags: [networking, stp, cisco]
section: networking
series: stp
background: "/img/posts/stp-1/bg-stp.jpg"
cover_position: "center 85%"
---

## Where we are

In [Part 2]({% post_url 2026-12-05-Taking-control-of-the-root-bridge %}), we put the root bridges where they belong: DSW1 for VLANs 1, 10 and 20, DSW2 for VLANs 30 and 40, each one secondary for the other. That decides the *center* of each tree.

But the root is only half the story. Once the root is fixed, every other switch still has to pick **which of its ports leads to the root**, and that choice decides which links carry traffic and which ones sit there blocking. Most of the time the default choice is fine. Sometimes it isn't: a link is slower than the others, it goes through a box you don't trust, or you just want the traffic to take a specific path.

That's what this part is about. No more moving the root. We're going to bend the paths *around* it, with two tools:

- **Port cost**: changes how "expensive" a link looks.
- **Port priority**: breaks ties between links that look the same.

At the client, this was the part that made me slow down. Changing a cost or a priority looks harmless, one line on one interface. But every one of these changes triggers a reconvergence, and on their network that meant 30 seconds of outage each time. You'll see it in the screenshots: every change puts a port back into *listening*.

---

## Quick reminder: how a switch picks its root port

When a non-root switch has several ways to reach the root, it compares them in this order and stops at the first difference:

| Order | Criteria | Where it comes from |
|---|---|---|
| 1 | Lowest **root path cost** | Cost advertised by the neighbor + cost of my own port |
| 2 | Lowest **sender Bridge ID** | The neighbor's priority + MAC |
| 3 | Lowest **sender port priority** | The neighbor's port priority |
| 4 | Lowest **sender port number** | The neighbor's port number |

Keep an eye on the word *sender*. Steps 2 to 4 are about the **neighbor**, not about you. That's going to matter a lot in the second half of this post.

---

## Part A: Changing the path with port cost

### The goal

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

### Attempt 1: make the direct link more expensive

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

### Attempt 2: push Gi0/1 out of the way too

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

### Side experiment: the long path cost method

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

## Part B: Port priority, and why you set it on the other switch

### The situation

Now ASW1 in VLAN 10. It has two links to DSW1 (the root):

![ASW1 before port priority change](/img/posts/stp-3/before_port_priority_change.png)

| ASW1 port | Connected to | Root path cost | Sender BID | Sender port ID |
|---|---|---|---|---|
| Gi0/0 | DSW1 Gi0/2 | 4 | DSW1 | **128.3** |
| Gi0/1 | DSW1 Gi0/3 | 4 | DSW1 | 128.4 |

Same cost, same neighbor. The tie goes all the way down to the sender port ID, and DSW1 Gi0/2 (128.3) beats DSW1 Gi0/3 (128.4). So Gi0/0 is root port, Gi0/1 is blocked.

Let's say I want ASW1 to use Gi0/1 instead.

### The trap

The first instinct is to go on ASW1 and change something on Gi0/1. But look at the table again: what's being compared is the **sender** port ID, meaning DSW1's ports. ASW1's own port priority isn't part of its root port decision at all. You could change it all day on ASW1 and nothing would happen.

The setting has to go on **DSW1**, the upstream switch, on the port facing the link we want to win:

```
DSW1(config)# interface g0/3
DSW1(config-if)# spanning-tree vlan 10 port-priority 64
```

![Changing port-priority on DSW1 Gi0/3](/img/posts/stp-3/change_uplink_dsw1_port-priority.png)

Default port priority is 128. Lower is better. And unlike the cost, this one I set **per VLAN**, so only VLAN 10 is affected.

### The result

![ASW1 after port priority change](/img/posts/stp-3/after_port_priority_change.png)

Gi0/1 is now the root port, Gi0/0 is blocked. DSW1 now advertises Gi0/3 as 64.4 and Gi0/2 as 128.3, so 64.4 wins and ASW1 switches over. Root cost stays at 4, because both links cost the same. Only the tiebreaker changed.

The ASW1 output alone doesn't show it, but you can see the new value on DSW1 itself with `show spanning-tree vlan 10`: Gi0/3 shows up as `64.4` in the Prio.Nbr column.

### When would you actually use this?

Port priority only works in a specific situation: **two or more parallel links between the same two switches**, with the same cost. That's exactly what we have between DSW1 and ASW1. In that case, cost and Bridge ID can't break the tie, so port priority is the clean way to choose which link forwards.

If the links go to *different* switches, port priority won't help you (the decision happens earlier, at the Bridge ID step). In that case, cost is your tool.

And honestly, in a modern network, two parallel links between the same switches should usually be an EtherChannel, so STP sees one logical link and both cables carry traffic. But that's a topic for another day.

---

## Putting everything back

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

## What I take away from this part

- **Cost changes the path, priority breaks ties.** Cost is the main tool. Port priority only matters when everything else is equal.
- **Look at all the alternatives before changing a cost.** My first change pushed the traffic to a path I didn't want, because of a tie I hadn't thought about.
- **Settings interact.** The secondary root priority from Part 2 decided a tie in this part.
- **Interface cost applies to all VLANs, unless you use the per-VLAN command.**
- **Port priority is configured on the upstream switch**, because the downstream switch compares the *sender's* port ID.
- **Use the same path cost method everywhere.** Mixing short and long gives you a tree that makes no sense.
- **Every change triggers a reconvergence.** In this lab, it's a few lines in LIS. On a production network running classic STP, it's up to 30 to 50 seconds of outage, every single time.

That last point is the one that hit hardest at the client. Each "small tweak" to fix something was itself a mini outage. Which brings us to the obvious question: why does it take this long, and how do we make it faster?

## Next up

In [Part 4]({% post_url 2026-12-05-edge-features-and-rapid-pvst %}), we'll look at the **edge features** (PortFast, BPDU Guard, Root Guard and friends) that protect the tree we've built, so end-user ports come up instantly and a rogue switch plugged into the wrong port can't steal the root. Then we'll move to **Rapid PVST+** and finally get rid of those 30-second outages.
