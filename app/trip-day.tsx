import TripRoute from "./(tabs)/trip";
import { TripSectionFrame } from "@/components/TripSectionFrame";

export default function TripDayRoute() {
  return (
    <TripSectionFrame pathname="/trip-day" expand>
      <TripRoute sectionDay />
    </TripSectionFrame>
  );
}
