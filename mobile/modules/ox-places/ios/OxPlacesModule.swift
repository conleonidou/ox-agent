import CoreLocation
import ExpoModulesCore
import MapKit

/**
 Shops near a visit (docs/place-lookup-design.md, sections 4.1–4.6), and the home map
 (OxPlacesMapView, docs/places-map-design.md). The only OX code allowed to use MapKit. It sends Apple Maps one position and a radius, nothing else, and only with an ALLOW decision
 from the deterministic place-lookup check in JavaScript; it checks that decision and the request's
 bounds again here. Results are reduced to name, category and distance.
 */
public class OxPlacesModule: Module {
  private static let offKey = "ox.places.off"
  private static let mapOffKey = "ox.places.map.off"
  /** The person's "Show the map" switch; on unless turned off (docs/places-map-design.md, section 5). */
  static var mapEnabled: Bool { !UserDefaults.standard.bool(forKey: mapOffKey) }
  private static let maxResults = 5
  private static let maxName = 120
  /** Fixed in code; never configurable and never chosen by a model (section 4.3). */
  private static let categories: [MKPointOfInterestCategory] = [
    .store, .foodMarket, .pharmacy, .bakery, .cafe, .restaurant, .brewery, .winery, .gasStation, .fitnessCenter,
  ]

  public func definition() -> ModuleDefinition {
    Name("OxPlaces")

    /** The person's "Name nearby shops" switch; on unless turned off. */
    Function("enabled") { () -> Bool in
      !UserDefaults.standard.bool(forKey: Self.offKey)
    }

    Function("setEnabled") { (on: Bool) in
      if on {
        UserDefaults.standard.removeObject(forKey: Self.offKey)
      } else {
        UserDefaults.standard.set(true, forKey: Self.offKey)
      }
    }

    Function("mapEnabled") { () -> Bool in
      Self.mapEnabled
    }

    Function("setMapEnabled") { (on: Bool) in
      if on {
        UserDefaults.standard.removeObject(forKey: Self.mapOffKey)
      } else {
        UserDefaults.standard.set(true, forKey: Self.mapOffKey)
      }
    }

    /** The home map; it draws nothing and fetches nothing without an ALLOW decision. */
    View(OxPlacesMapView.self) {
      Events("onPinPress")
      Prop("decision") { (view: OxPlacesMapView, decision: [String: String]) in
        view.setDecision(decision)
      }
      Prop("pins") { (view: OxPlacesMapView, pins: [MapPin]) in
        view.setPins(pins)
      }
      Prop("cornerRadius") { (view: OxPlacesMapView, radius: Double) in
        view.setCornerRadius(radius)
      }
    }

    AsyncFunction("nearbyShops") { (decision: [String: String], lat: Double, lon: Double, radiusM: Int, promise: Promise) in
      guard decision["kind"] == "ALLOW", decision["reason"] == "ALLOWED" else {
        promise.reject("ERR_NOT_ALLOWED", "The place-lookup check did not allow this request")
        return
      }
      guard !UserDefaults.standard.bool(forKey: Self.offKey),
        (30...150).contains(radiusM),
        lat.isFinite, lon.isFinite, abs(lat) <= 90, abs(lon) <= 180
      else {
        promise.reject("ERR_INVALID_REQUEST", "The place lookup is off or out of bounds")
        return
      }
      let center = CLLocationCoordinate2D(latitude: lat, longitude: lon)
      let request = MKLocalPointsOfInterestRequest(center: center, radius: CLLocationDistance(radiusM))
      request.pointOfInterestFilter = MKPointOfInterestFilter(including: Self.categories)
      MKLocalSearch(request: request).start { response, error in
        if let error = error as? MKError, error.code == .placemarkNotFound {
          promise.resolve([[String: Any]]())
          return
        }
        guard let items = response?.mapItems else {
          promise.reject("ERR_LOOKUP_FAILED", "Apple Maps did not answer")
          return
        }
        let origin = CLLocation(latitude: lat, longitude: lon)
        let shops: [[String: Any]] = items.compactMap { item in
          guard let name = item.name?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty,
            let location = Self.location(of: item)
          else { return nil }
          return [
            "name": String(name.prefix(Self.maxName)),
            "category": item.pointOfInterestCategory?.rawValue ?? "",
            "distanceM": origin.distance(from: location).rounded(),
          ]
        }
        .sorted { ($0["distanceM"] as! Double) < ($1["distanceM"] as! Double) }
        promise.resolve(Array(shops.prefix(Self.maxResults)))
      }
    }
  }

  private static func location(of item: MKMapItem) -> CLLocation? {
    if #available(iOS 26.0, *) { return item.location }
    return item.placemark.location
  }
}
