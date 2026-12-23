// @ts-ignore - no type definitions available for node-internet-radio
import internetradio from "node-internet-radio"
import { Station, StationProtocol } from "./schemas"
import { ERROR_STATION_FETCH_FAILED } from "./constants"

function getProtocol(protocol: StationProtocol) {
  switch (protocol) {
    case "shoutcastv1":
      return internetradio.StreamSource.SHOUTCAST_V1
    case "shoutcastv2":
      return internetradio.StreamSource.SHOUTCAST_V2
    case "icecast":
      return internetradio.StreamSource.ICECAST
    case "raw":
      return internetradio.StreamSource.STREAM
    default:
      return internetradio.StreamSource.SHOUTCAST_V2
  }
}

/** node-internet-radio leaves out the stream status, so ask the station for it. */
async function isOnAir(url: string): Promise<boolean> {
  const res = await fetch(new URL("/statistics", url), { signal: AbortSignal.timeout(5000) })
  if (!res.ok) throw new Error(ERROR_STATION_FETCH_FAILED)
  return /<STREAMSTATUS>1<\/STREAMSTATUS>/.test(await res.text())
}

const getStation = async (
  url: string,
  protocol: StationProtocol = "shoutcastv2",
): Promise<Station> => {
  const streamProtocol = getProtocol(protocol)

  const station = await new Promise<Station>((resolve, reject) => {
    internetradio.getStationInfo(
      url,
      (error: any, station: Station) => {
        if (error) {
          return reject(new Error(ERROR_STATION_FETCH_FAILED))
        }
        return resolve(station)
      },
      streamProtocol,
    )
  })

  if (station.title || protocol !== "shoutcastv2") return station
  return { ...station, onAir: await isOnAir(url) }
}

export default getStation
