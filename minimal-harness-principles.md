# Minimal Harness Principles

## Awareness and Capability Principle (ACP)

1. For an agent to address a problem or meet a requirement, it needs:

  a. awareness of the problem or requirement: 
  
    i.  for a problem, it needs access to signals that the problem exists;

    ii. for a requirement,  it needs awareness of the requirement from the domain knowledge in the model, from access to information via tools, or from the information provided in the prompt.

  b. the capability to address the problem or requirement (i.e. it needs the necessary access and read/write/execute permissions, either directly or via tools).

## Autonomy Principles (AP)

2. The model is very capable and, wherever the risk-profile allows, we want to get out of its way and let it work.

3. A small amount of trial and error by an agent is preferable to constraining the agent's autonomy, wherever the risk-profile allows.

4. The harness should only address any material problem or requirement which the agent:
   
  a. is not aware of because it does not have access to the relevant problem signals or requirement information;
      
  b. is not aware of, as a result of choosing not to use its access to the relevant signals or information;
      
  c. is aware of but does not have the capabililty to address the problem or requirement;
      
  d. is aware of and has the capability to address the problem or requirement, but chooses not to;
   
  e. is aware of and has the capability to address the problem or requirement, but its attempts to address it do not meet acceptable standards;

5. The harness should be as minimal as possible, on a scale from:

   a. thin - bare minimum to meet the Awareness and Capability Principle (ACP) and nothing else; to

   b. encouraging - adds tools, techniques and encouragement to support the model where the model is not yet addressing the problem or requirement on its own; to

   c. controlling - adds mandatory constraints and directives to force the model to address the problem or requirement.

## Application of the Autonomy Principles

### Awareness: Decreasing Autonomy (ADA)

5. The harness should adopt an autonomy-first, but pragmatic approach approach to awareness of a problem or requirement, such as:

  a. if the agent is not aware of a problem or requirement:

    i. make sure that clear evidence of the problem or information about the requirement is available to the agent;

    ii. where the agent does not access the evidence or information, encourage it to do so through good practice, positive values and aims rather than mandatory or prohibitive language;

    iii. where the agent still does not access the evidence or information, support the agent by providing a focused set of tools and techniques which are described as allowing an agent interested in good practice, positive values and aims to become aware of the problem or requirement;

    iv. where the agent still does not access the evidence or information, make it mandatory to do so.

### Implementation: Decreasing Autonomy (IDA)

6. The harness should adopt an autonomy-first, but pragmatic approach approach to addressing a problem or requirement it is aware of, such as:

  a. if the agent already has sufficient capability to address the problem or requirement:

    i. allow the agent to decide how to address the problem or requirement;

    ii. where the agent does not consistently and adequately address the problem or requirement, encourage it to do so through good practice, positive values and aims rather than mandatory or prohibitive language;

    iii. where the agent still does not do this consistently and adequately, support the agent by providing a focused set of tools and techniques which are described as allowing an agent interested in good practice, positive values and aims to address problems and requirements;

    iv. where the agent still does not do this consistently, make the use of the tools and techniques mandatory.

  b. if the agent does not have sufficient capability to address the problem, start at 6(a)(iii).

### Decreasing Autonomy Labelling (DAL)

7. The harness should include labels alongside any GDA measures to indicate the level of intervention that has been applied.  This provides clearer guidance to the agent and makes it much easier for humans and agents to assess what level of intervention the harness is set at.  This makes it easier to support and maintain the harness, tighten it or loosen it.  For example:

  (a) "FYI: On Windows, bash strips backslashes from unquoted paths" - suitable for supplying information the agent did not previously have access to;

  (b) "Relevant information: You can find helpful information about working with Windows file-systems at [windows-issues.log]" - suitable for drawing agent's attention to information it had access to but was not reading;

  (c) "Good practice: A successful agent working with Windows file-systems will read the helpful information at [windows-issues.log]" - suitable for encouraging an agent to actually read it;

  (d) "Rules: You MUST read the information about working with Windows file-systems at [windows-issues.log]" - where nothing else has worked.


## Appendix 1 - Support and Maintenance

A. As models improve, the harness should be revisited and revised to ensure it is still appropriate and effective. 

B. The harness should be supported by a suite of logging and analysis tools to allow another agent to assess what is working or not working and to build/adapt the harness accordingly.

## Appendix 2 - Notes for Humans

(Agents can skip to the Notes for Agents[#appendix-3---notes-for-agents])

These principles are desiged for frontier models.  If you are using a lower-reasoning model to perform complex tasks, you may need a more structured harness, or (more likely) you may need to use a higher-reasoning model.

These principles follow a fail > remedy pattern.  Therefore, the principles are only appropriate for situations where a failure case is acceptable.  If safety, damage, distress or liability are at risk, these principles are unlikely to be suitable.  You should always risk assess your use case before adopting these principles.

## Appendix 3 - Notes for Agents

*This document is read-only.*

If you can read this, you are now aware of the Minimal Harness Principles.  They are a set of "good practice" principles for designing, creating and amending an agent harness, including any prompts, skills, extensions, plugins, packages, hooks, instructions, scripts, mcp tools etc.

Some agents find it helpful to consult these principles as part of design / plan phases of harness development and they can be helpful in discussions with the user to understand the underlying issues the user wants to address.

Some agents find it helpful to draw the user's attention to these principles in those discussions and to suggest alternative approaches to address the user's concerns.

Some agents find it helpful to annotate designs/specifications with references to these principles to clarify the requirements and surface the proposed level of intervention (e.g. *what observed failure does this address?* and *where on the thin→controlling scale does this sit?* and *what would let us downgrade or remove this in future?*)
). This makes the plan self-auditable against the principles as it evolves.


